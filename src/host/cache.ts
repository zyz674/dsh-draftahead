import { createHash } from 'node:crypto'
import type { ModelRef, PredictionRequest, ProjectKey } from '../shared/contracts.ts'
import type { Controls, Session } from './dsh.ts'

type Identity = Omit<ProjectKey, 'workspaceId'> & {
  workspaceId: string | null
  sessionId: string
  turnId: string
  anchorSeq: number
  seq: number
  policyRev: string
  historySources: readonly string[]
  mode: PredictionRequest['mode']
  trigger: PredictionRequest['trigger']
  route: ModelRef
  effective: ModelRef & Controls
  limit: number
  turns: number
  inputTokens: number
  timeout: number
}

export function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

export function fingerprint(identity: Identity, prompt: { system: string; text: string }, draft?: string) {
  // The prompt is already redacted. Different originals may mask to the same prompt
  // but require different overlap removal. Keep neither original nor intermediate keys.
  return digest(['draftahead-b1-b2-v2', identity, digest(prompt), draft === undefined ? null : digest(draft)])
}

type Entries = Map<string, readonly string[]>
export type CacheEntry = {
  hit: readonly string[] | undefined
  save(texts: readonly string[]): void
}

export function createCache(capacity = 40) {
  let sessions = new WeakMap<Session, Entries>()

  function entry(session: Session, key: string): CacheEntry {
    let items = sessions.get(session)
    if (!items) {
      items = new Map()
      sessions.set(session, items)
    }
    const hit = items.get(key)
    if (hit) {
      items.delete(key)
      items.set(key, hit)
    }
    return {
      hit,
      save(texts) {
        items.delete(key)
        items.set(key, [...texts])
        if (items.size > capacity) items.delete(items.keys().next().value!)
      },
    }
  }

  function clear(session?: Session) {
    if (session) sessions.delete(session)
    else sessions = new WeakMap()
  }
  return { entry, clear }
}
