import { inspectTurns } from '../core/session.ts'
import { HistorySessionSummarySchema } from '../shared/contracts.ts'
import type { Host, Session } from './dsh.ts'
import { identifier, reject } from './http.ts'

export function workspaceId(ctx: Host, sessionId: string) {
  const registry = Object.hasOwn(ctx, 'workspaceRegistry') ? ctx.workspaceRegistry : ctx.get?.('workspaceRegistry')
  const id = registry?.resolveBySession(sessionId)?.id
  return typeof id === 'string' && id.trim() ? id : null
}

function persistence(ctx: Host) {
  return Object.hasOwn(ctx, 'sessionPersistence') ? ctx.sessionPersistence : ctx.get?.('sessionPersistence')
}

export function checkOwner(ctx: Host, session: Session, workspace: string) {
  if (ctx.sessions.get(session.id) !== session || workspaceId(ctx, session.id) !== workspace) reject('stale')
}

export const historyId = identifier.refine(id => !/[\\/]/u.test(id) && id !== '.' && id !== '..')

export async function listHistory(ctx: Host, session: Session, workspace: string, signal: AbortSignal) {
  const store = persistence(ctx)
  const rows = await store?.list({ signal }) ?? []
  signal.throwIfAborted()
  checkOwner(ctx, session, workspace)
  const allowed = new Map<string, number | undefined>()
  for (const { header, eventCount, formatStatus } of rows) {
    const id = header?.id
    if (id === session.id || formatStatus === 'migration-required' || !historyId.safeParse(id).success ||
        workspaceId(ctx, id) !== workspace) continue
    allowed.set(id, eventCount)
  }
  // rc.1 SessionHeader has createdAt, not updatedAt or a title. Never derive a
  // title from messages, or pass header, cwd, location or revision to the client.
  return {
    availableHistorySessions: [...allowed.keys()].map(id => HistorySessionSummarySchema.parse({ id })),
    allowed, store,
  }
}

export async function historySummaries(ctx: Host, session: Session, workspace: string,
  ids: string[], signal: AbortSignal) {
  const { allowed, store } = await listHistory(ctx, session, workspace, signal)
  const summaries: string[] = []
  const sources: string[] = []
  if (!store) return { summaries, sources }
  const limit = 128
  for (const id of ids.filter(id => allowed.has(id)).slice(0, 3)) {
    const check = () => {
      signal.throwIfAborted()
      checkOwner(ctx, session, workspace)
      if (workspaceId(ctx, id) !== workspace) reject('stale')
    }
    check()
    const handle = await store.open(id, 'read', { signal })
    try {
      check()
      const inherited = handle.inheritedEventCount
      if (handle.id !== id || handle.access !== 'read' || !Number.isSafeInteger(inherited) || inherited < 0) continue
      const count = allowed.get(id)
      const offset = Math.max(inherited, (count ?? 0) - limit)
      // One sentinel event detects an unknown/changed tail. Do not summarize
      // an old prefix if later events could have compacted or replaced it.
      const { events } = await handle.read(offset, limit + 1, { signal })
      check()
      if (events.length > limit || events.some((e, i) => e.seq !== offset + i)) continue
      const turns = inspectTurns(events, 2)?.context.recentTurns
      if (!turns?.length) continue
      summaries.push(Array.from(turns.join('\n')).slice(-320).join(''))
      sources.push(id)
    } finally {
      await handle.close()
    }
  }
  return { summaries, sources }
}
