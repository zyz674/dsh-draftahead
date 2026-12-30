import { randomUUID } from 'node:crypto'
import { renameSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute } from 'node:path'
import { dshPath, resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { z } from 'zod'
import {
  DEFAULT_CONFIG, LineConfigSchema, LocalConfigSchema, PrivacySchema,
  type DraftAheadConfig, type SettingsRequest, type SettingsSnapshot,
} from '../shared/contracts.ts'
import type { Host } from './dsh.ts'
import { identifier, parse, reject } from './http.ts'

const write = { op: z.literal('write'), policyRev: identifier }
export const settingsSchema = z.union([
  z.strictObject({ op: z.literal('read') }),
  z.strictObject({ ...write, section: z.literal('line'), value: LineConfigSchema }),
  z.strictObject({ ...write, section: z.literal('local'), value: LocalConfigSchema }),
  z.strictObject({ ...write, section: z.literal('privacy'), value: PrivacySchema }),
])

function checkSettings({ line, local, privacy }: DraftAheadConfig) {
  if (line.route.kind === 'fixed') {
    parse(identifier, line.route.provider)
    parse(identifier, line.route.model)
  }
  for (const provider of privacy.authorizedProviders) parse(identifier, provider)
  const mappings = new Set<string>()
  for (const { provider, fromModel, toModel } of privacy.approvedFallbacks) {
    for (const id of [provider, fromModel, toModel]) parse(identifier, id)
    const key = JSON.stringify([provider, fromModel])
    if (fromModel === toModel || mappings.has(key)) reject('invalid')
    mappings.add(key)
  }
  for (const platform of Object.values(local.shortcuts)) {
    const used = new Set<string>()
    for (const binding of Object.values(platform)) {
      if (binding === null) continue
      const modifiers = parse(identifier, binding).toLowerCase().split('+')
      const rawKey = modifiers.pop()!
      const key = rawKey === 'return' ? 'enter' : rawKey === 'esc' ? 'escape' : rawKey
      const normalized = [...modifiers.sort(), key].join('+')
      if (!key || modifiers.some(m => !['alt', 'ctrl', 'shift', 'meta'].includes(m)) ||
          new Set(modifiers).size !== modifiers.length || used.has(normalized) ||
          ['backspace', 'delete', 'space', 'altgraph'].includes(key) ||
          (key === 'enter' && !modifiers.includes('alt')) ||
          ([...key].length === 1 && !modifiers.some(m => m !== 'shift'))) reject('invalid')
      used.add(normalized)
    }
  }
}

function locations(profile: Host['profileContext']) {
  if (!profile?.home || !isAbsolute(profile.home) || !profile.name?.trim() ||
      /[\\/\0]|[. ]$/.test(profile.name) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(profile.name)) return
  const dshHome = resolveDshHome(profile.home)
  const segment = encodeURIComponent(profile.name)
  return {
    partition: { dataRoot: dshPath({ category: 'data', dshHome }), profile: profile.name },
    local: dshPath({ category: 'config', dshHome }, 'dsh-draftahead', segment, 'local.json'),
    privacy: dshPath({ category: 'data', dshHome }, 'dsh-draftahead', segment, 'privacy.json'),
    memory: dshPath({ category: 'data', dshHome }, 'dsh-draftahead', segment, 'memory'),
    stats: {
      ledger: dshPath({ category: 'data', dshHome }, 'dsh-draftahead', segment, 'ledger.json'),
      display: dshPath({ category: 'state', dshHome }, 'dsh-draftahead', segment, 'stats.json'),
    },
  }
}

export async function load<T>(path: string, schema: z.ZodType<T>, defaults: T): Promise<T> {
  try {
    return schema.parse(JSON.parse(await readFile(path, 'utf8')))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return defaults
    throw error
  }
}

export async function saveFiles(files: [string, unknown][], signal?: AbortSignal,
  guard?: () => void, changed?: () => void) {
  const staged: [string, string][] = []
  try {
    for (const [path, value] of files) {
      const temp = path + '.' + randomUUID() + '.tmp'
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      staged.push([temp, path])
      await writeFile(temp, JSON.stringify(value), { signal, mode: 0o600, flag: 'wx' })
    }
    // No yield between the last ownership/revocation check and publication.
    signal?.throwIfAborted()
    guard?.()
    try {
      for (const [temp, path] of staged) renameSync(temp, path)
    } finally {
      changed?.()
    }
  } finally {
    await Promise.all(staged.map(([temp]) => rm(temp, { force: true })))
  }
}

export function createSettings(ctx: Host, row: Record<string, unknown>, invalidate: () => void) {
  // Cordis throws on direct access to an absent optional service.
  const paths = locations(Object.hasOwn(ctx, 'profileContext') ? ctx.profileContext : ctx.get?.('profileContext'))
  const lifetime = new AbortController()
  let policyRev: string = randomUUID()
  let config: DraftAheadConfig | undefined
  let writing = false
  let saving: Promise<void> | undefined

  // Loader config is flat and can have unrelated keys. Never project those to the Client.
  const ready = (async () => {
    const line = LineConfigSchema.parse({
      ...DEFAULT_CONFIG.line,
      ...Object.fromEntries(Object.entries(row).filter(([key]) => Object.hasOwn(DEFAULT_CONFIG.line, key))),
    })
    const local = paths ? await load(paths.local, LocalConfigSchema, DEFAULT_CONFIG.local) : DEFAULT_CONFIG.local
    const privacy = paths ? await load(paths.privacy, PrivacySchema, DEFAULT_CONFIG.privacy) : DEFAULT_CONFIG.privacy
    lifetime.signal.throwIfAborted()
    checkSettings({ line, local, privacy })
    config = { line, local, privacy }
  })().catch(() => { config = undefined })

  function editor() {
    const entry = ctx.fiber?.entry
    const service = ctx.get?.('configEditor')
    return entry && typeof service?.edit === 'function' ? { entry, service } : undefined
  }

  function snapshot(): SettingsSnapshot {
    if (lifetime.signal.aborted) reject('unavailable')
    if (!config) reject('storage_failed')
    if (writing) reject('stale')
    return { config, policyRev, canEditLine: !!editor() }
  }

  function rotate() {
    policyRev = randomUUID()
    invalidate()
  }

  // Policy writes share a single compare-and-swap, including the memory routes.
  async function change(revision: string, persist: (signal: AbortSignal) => Promise<void>, reload = false) {
    if (snapshot().policyRev !== revision) reject('stale')
    writing = true
    rotate()
    try {
      const pending = persist(lifetime.signal)
      if (!reload) saving = pending
      await pending
    } catch {
      reject('storage_failed')
    } finally {
      saving = undefined
      writing = false
    }
    if (lifetime.signal.aborted) reject('stale')
    return policyRev
  }

  async function handle(request: SettingsRequest) {
    const current = snapshot()
    if (request.op === 'read') return current
    if (request.policyRev !== current.policyRev) reject('stale')
    const next = { ...current.config, [request.section]: request.value }
    checkSettings(next)
    const target = editor()
    if (request.section === 'line' && !target) reject('unavailable')
    if (request.section !== 'line' && !paths) reject('storage_failed')

    // Claim the revision synchronously. Block material collection and cancel
    // existing work before the first await, including a potentially slow reload.
    await change(request.policyRev, async signal => {
      if (request.section === 'line') {
        await target!.service.edit(target!.entry, previous => {
          signal.throwIfAborted()
          return { ...previous, ...request.value }
        })
      } else {
        await saveFiles([[paths![request.section], request.value]], signal)
      }
      config = next
    }, request.section === 'line')
    return snapshot()
  }

  return {
    ready, snapshot, handle, change, rotate, partition: paths?.partition, memoryRoot: paths?.memory, stats: paths?.stats,
    signal: lifetime.signal,
    async dispose() {
      lifetime.abort()
      rotate()
      config = undefined
      // Wait for file cleanup, never for configEditor (which can itself cause this reload).
      await saving?.catch(() => {})
    },
  }
}
