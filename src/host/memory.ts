import { randomUUID } from 'node:crypto'
import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { cardsSchema, enabledCards, eventSchema, evidence, limitCards, mergeCards, safeRule } from '../core/memory.ts'
import { redact } from '../core/redact.ts'
import type { AuthorizedContext } from '../core/prompts/context.ts'
import type { Distillation, FeedbackEvent, MemoryCard, MemoryRequest, MemorySnapshot, SettingsSnapshot } from '../shared/contracts.ts'
import type { Host, Session } from './dsh.ts'
import { checkOwner, historyId, historySummaries, listHistory, workspaceId } from './history.ts'
import { identifier, Refusal, reject } from './http.ts'
import { load, saveFiles, type createSettings } from './settings.ts'

const save = {
  op: z.literal('save'), policyRev: identifier, id: identifier.optional(),
  rule: z.string().trim().min(1).max(512).refine(safeRule), enabled: z.boolean(),
}
const remove = { op: z.literal('delete'), policyRev: identifier, id: identifier }
const clear = { op: z.literal('clear'), policyRev: identifier }
const globalTarget = { scope: z.literal('global') }
const projectTarget = { scope: z.literal('project'), sessionId: identifier }
export const memorySchema = z.union([
  z.strictObject({ op: z.literal('read'), ...globalTarget }),
  z.strictObject({ op: z.literal('read'), ...projectTarget }),
  z.strictObject({ ...save, ...globalTarget }), z.strictObject({ ...save, ...projectTarget }),
  z.strictObject({ ...remove, ...globalTarget }), z.strictObject({ ...remove, ...projectTarget }),
  z.strictObject({ ...clear, ...globalTarget }), z.strictObject({ ...clear, ...projectTarget }),
  z.strictObject({ op: z.literal('authorize_history'), policyRev: identifier, sessionId: identifier,
    historySessionIds: z.array(historyId).max(256) }),
  z.strictObject({ op: z.literal('clear_all'), policyRev: identifier }),
]).transform((value): MemoryRequest => {
  if (value.op !== 'save') return value
  const { id, ...fields } = value
  return { ...fields, ...id !== undefined && { id } }
})

const globalSchema = z.strictObject({ cards: cardsSchema('global') })
const projectSchema = z.strictObject({
  workspaceId: z.string(), cards: cardsSchema('project'), historySessionIds: z.array(historyId),
  feedback: z.array(eventSchema), processed: z.int().nonnegative(),
})
type Project = z.infer<typeof projectSchema>

function emptyProject(workspaceId: string): Project {
  return { workspaceId, cards: [], historySessionIds: [], feedback: [], processed: 0 }
}

function edit(cards: MemoryCard[], request: Extract<MemoryRequest, { op: 'save' | 'delete' }>, limit: number) {
  const index = cards.findIndex(c => c.id === request.id)
  if (request.id !== undefined && index < 0) reject('invalid')
  if (request.op === 'delete') return cards.filter(c => c.id !== request.id)
  const { scope, enabled } = request
  const fields = { rule: redact(request.rule), enabled, updatedAt: new Date().toISOString(), non_authorizing: true as const }
  if (index < 0) {
    if (cards.length >= limit) reject('invalid')
    cards.push({ id: randomUUID(), source: 'manual', scope, ...fields })
  } else {
    cards[index] = { ...cards[index]!, ...fields }
  }
  return limitCards(cards, limit)
}

export function createMemory(ctx: Host, settings: ReturnType<typeof createSettings>) {
  function root() {
    if (!settings.memoryRoot) reject('storage_failed')
    return settings.memoryRoot
  }
  const globalFile = () => join(root(), 'global.json')
  const projects = () => join(root(), 'projects')
  function projectFile(workspace: string) {
    const segment = encodeURIComponent(workspace).replace(/^(?=(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$))./i,
      c => '%' + c.charCodeAt(0).toString(16))
    return join(projects(), segment + '.json')
  }
  const globalData = () => load(globalFile(), globalSchema, { cards: [] })
  async function projectData(workspace: string) {
    const data = await load(projectFile(workspace), projectSchema, emptyProject(workspace))
    // Case-insensitive filesystems must never alias two independent registry ids.
    if (data.workspaceId !== workspace) reject('storage_failed')
    return data
  }

  // A profile owns both global and project files. Serialize the short local
  // read/modify/write sections only. Neither cold reads nor inference hold this queue.
  let pending = Promise.resolve()
  function serial<T>(work: () => Promise<T>) {
    const result = pending.then(() => {
      settings.signal.throwIfAborted()
      return work()
    })
    pending = result.then(() => {}, () => {})
    return result.catch(error => {
      if (error instanceof Refusal) throw error
      reject('storage_failed')
    })
  }

  function check(revision: string) {
    if (settings.snapshot().policyRev !== revision) reject('stale')
  }

  async function handle(req: MemoryRequest, signal: AbortSignal): Promise<MemorySnapshot> {
    const { config, policyRev } = settings.snapshot()
    if (req.op !== 'read' && req.policyRev !== policyRev) reject('stale')
    if (req.op === 'clear_all') {
      return serial(async () => {
        signal.throwIfAborted()
        const revision = await settings.change(policyRev, async () => {
          const files = await readdir(projects()).catch(error => {
            if (error.code === 'ENOENT') return []
            throw error
          })
          for (const name of files) if (name.endsWith('.json')) await rm(join(projects(), name), { force: true })
          await rm(globalFile(), { force: true })
        })
        return { policyRev: revision, cards: [] }
      })
    }
    const session = 'sessionId' in req ? ctx.sessions.get(req.sessionId) : undefined
    const workspace = session && workspaceId(ctx, session.id)
    if ('sessionId' in req && (!workspace || session?.id !== req.sessionId)) reject('unavailable')
    const strict = config.privacy.mode === 'strict'
    if (strict) {
      if (req.op === 'read') return { policyRev, cards: [], ...workspace && { historySessionIds: [], availableHistorySessions: [] } }
      if (req.op === 'save' || (req.op === 'authorize_history' && req.historySessionIds.length)) reject('forbidden')
    }
    const history = workspace && session && !strict && (req.op === 'read' ||
      (req.op === 'authorize_history' && req.historySessionIds.length > 0))
      ? await listHistory(ctx, session, workspace, signal) : undefined
    const owner = () => {
      if (workspace && session) checkOwner(ctx, session, workspace)
      if (req.op === 'authorize_history' && req.historySessionIds.some(id =>
        !history?.allowed.has(id) || workspaceId(ctx, id) !== workspace)) reject('forbidden')
    }
    return serial(async () => {
      check(policyRev)
      owner()
      const project = workspace ? await projectData(workspace) : undefined
      if (project && workspace && req.op === 'clear') Object.assign(project, emptyProject(workspace))
      const data = project ?? (req.op === 'clear' ? { cards: [] } : await globalData())
      const limit = project ? config.local.maxProjectRules : config.local.maxGlobalRules
      signal.throwIfAborted()
      check(policyRev)
      owner()
      let revision = policyRev
      if (req.op !== 'read') {
        if (req.op === 'authorize_history') project!.historySessionIds = [...new Set(req.historySessionIds)]
        if (req.op === 'save' || req.op === 'delete') {
          data.cards = edit(data.cards, req, limit)
          if (project && req.op === 'delete') project.processed = project.feedback.length
        }
        const path = workspace ? projectFile(workspace) : globalFile()
        revision = await settings.change(policyRev, lifetime => saveFiles([[path, data]], lifetime, owner))
        owner()
      }
      const same = (id: string) => workspaceId(ctx, id) === workspace
      return {
        policyRev: revision, cards: strict ? [] : limitCards(data.cards, limit),
        ...project && { historySessionIds: strict ? [] : project.historySessionIds.filter(same) },
        ...history && { availableHistorySessions: history.availableHistorySessions.filter(h => same(h.id)) },
      }
    })
  }

  async function material(session: Session, workspace: string | null, { config, policyRev }: SettingsSnapshot,
    signal: AbortSignal) {
    const authorized: AuthorizedContext = {}
    const { privacy, local } = config
    const p = privacy.permissions
    let sources: string[] = []
    if (privacy.mode !== 'strict') {
      if (p.globalPreferences) authorized.global = enabledCards((await globalData()).cards, local.maxGlobalRules).map(c => c.rule)
      signal.throwIfAborted()
      if (workspace && (p.projectPreferences || p.historyAnalysis)) {
        checkOwner(ctx, session, workspace)
        const project = await projectData(workspace)
        signal.throwIfAborted()
        if (p.projectPreferences) authorized.project = enabledCards(project.cards, local.maxProjectRules).map(c => c.rule)
        if (p.historyAnalysis && project.historySessionIds.length) {
          const history = await historySummaries(ctx, session, workspace, project.historySessionIds, signal)
          if (p.historyToModel) {
            authorized.history = history.summaries
            sources = history.sources
          }
        }
      }
    }
    check(policyRev)
    return { authorized, sources, current: () => sources.every(id => workspaceId(ctx, id) === workspace) }
  }

  function record(session: Session, workspace: string, policyRev: string, event: FeedbackEvent) {
    return serial(async () => {
      const guard = () => { check(policyRev); checkOwner(ctx, session, workspace) }
      guard()
      const project = await projectData(workspace)
      if (project.feedback.some(e => e.requestId === event.requestId)) return false
      project.feedback.push(event)
      if (project.feedback.length > 256) {
        project.feedback.shift()
        project.processed = Math.max(0, project.processed - 1)
      }
      await saveFiles([[projectFile(workspace), project]], settings.signal, guard)
      return !!evidence(project.feedback.slice(project.processed))
    })
  }

  async function batch(workspace: string, { config, policyRev }: SettingsSnapshot) {
    const project = await projectData(workspace)
    const edits = evidence(project.feedback.slice(project.processed))
    if (!edits) return
    const p = config.privacy.permissions
    const global = p.globalPreferences ? await globalData() : { cards: [] }
    check(policyRev)
    const visible = [
      ...p.projectPreferences ? enabledCards(project.cards, config.local.maxProjectRules) : [],
      ...enabledCards(global.cards, config.local.maxGlobalRules),
    ]
    return { edits: edits.slice(-10), visible }
  }

  function publish(workspace: string, snapshot: SettingsSnapshot, signal: AbortSignal, guard: () => void,
    batch: { edits: FeedbackEvent[]; visible: MemoryCard[] }, result: Distillation) {
    return serial(async () => {
      guard()
      const { privacy, local } = snapshot.config
      const project = await projectData(workspace)
      const files: [string, unknown][] = []
      const now = new Date().toISOString()
      let changed = false
      const merge = (cards: MemoryCard[], scope: MemoryCard['scope'], limit: number) => {
        const next = mergeCards(cards, scope, result, limit, batch.edits.length, now, batch.visible)
        if (JSON.stringify(next) !== JSON.stringify(cards)) changed = true
        return next
      }
      if (privacy.permissions.globalPreferences) {
        const global = await globalData()
        global.cards = merge(global.cards, 'global', local.maxGlobalRules)
        if (changed) files.push([globalFile(), global])
      }
      if (privacy.permissions.projectPreferences) project.cards = merge(project.cards, 'project', local.maxProjectRules)
      const last = project.feedback.findIndex(e => e.requestId === batch.edits.at(-1)?.requestId)
      if (last < project.processed) reject('stale')
      project.processed = last + 1
      files.push([projectFile(workspace), project])
      await saveFiles(files, signal, guard, changed ? settings.rotate : undefined)
    })
  }

  return { handle, material, record, batch, publish, drain: () => pending }
}
