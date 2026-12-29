import { randomUUID } from 'node:crypto'
import { inspectTurns } from '../core/session.ts'
import type { PredictionRequest, TurnAnchor, TurnRequest } from '../shared/contracts.ts'
import type { Host, Session } from './dsh.ts'
import { reject } from './http.ts'

type Anchor = TurnAnchor & {
  session: Session
  seq: number
  turn?: number
  start?: number
  expires: number
}

async function snapshot(ctx: Host, session: Session, signal: AbortSignal, maxTurns = 6) {
  const end = session.seq
  const first = Math.max(session.inheritedEventCount, session.firstLiveSeq)
  if (!Number.isSafeInteger(end) || !Number.isSafeInteger(first) || first < 0 || first > end) reject('unavailable')
  const from = Math.max(first, end - 2048)
  const events = await session.readEvents(from, end)
  signal.throwIfAborted()
  if (ctx.sessions.get(session.id) !== session || session.seq !== end) reject('stale')
  if (events.length !== end - from || events.some((event, i) => event.seq !== from + i)) reject('unavailable')
  const result = inspectTurns(events, maxTurns)
  if (!result || (!result.latest && from > first)) reject('unavailable')
  return { ...result, seq: end }
}

export function createTurns(ctx: Host) {
  const anchors = new Map<string, Anchor>()
  const automatic = new WeakMap<Session, number>()

  function discard(session?: Session) {
    for (const [view, anchor] of anchors) {
      if (!session || anchor.session === session) anchors.delete(view)
    }
  }

  async function issue(session: Session, request: TurnRequest, policyRev: string, signal: AbortSignal) {
    const { latest, seq } = await snapshot(ctx, session, signal)
    signal.throwIfAborted()
    if (session.seq !== seq) reject('stale')
    const running = latest && !latest.ended
    if (request.phase === 'running' && !running) reject('unavailable')
    if (request.phase === 'latest_completed' && !latest?.completed) reject('unavailable')
    if (request.phase === 'idle' && running) reject('unavailable')
    const result: TurnAnchor = { ...request, policyRev, turnId: randomUUID() }
    const now = Date.now()
    for (const [view, anchor] of anchors) if (anchor.expires <= now) anchors.delete(view)
    anchors.delete(request.viewId)
    if (anchors.size >= 256) anchors.delete(anchors.keys().next().value!)
    anchors.set(request.viewId, {
      ...result, session, seq, expires: now + 10 * 60_000,
      ...latest && { turn: latest.turn, start: latest.start },
    })
    return result
  }

  function verify(request: PredictionRequest, session: Session) {
    const anchor = anchors.get(request.viewId)
    if (!anchor || anchor.turnId !== request.turnId || anchor.session !== session ||
        anchor.policyRev !== request.policyRev || Date.now() >= anchor.expires) reject('stale')
    if (anchor.phase === 'latest_completed' && (request.mode !== 'next_message' || request.trigger !== 'manual')) {
      reject('forbidden')
    }
    if (request.mode === 'draft_continuation') reject('unavailable')
    if (anchor.phase === 'idle') reject('forbidden')
    return anchor
  }

  async function completed(anchor: Anchor, auto: boolean, signal: AbortSignal, maxTurns: number) {
    const { session } = anchor
    const { latest, seq, context } = await snapshot(ctx, session, signal, maxTurns)
    signal.throwIfAborted()
    if (anchors.get(anchor.viewId) !== anchor || session.seq !== seq || seq < anchor.seq) reject('stale')
    if (!latest?.completed || latest.turn !== anchor.turn || latest.start !== anchor.start) reject('unavailable')
    if (auto) {
      // No await between testing and claiming. Session identity separates restored instances.
      if ((automatic.get(session) ?? -1) >= latest.start) reject('stale')
      automatic.set(session, latest.start)
    }
    return { seq, context }
  }

  function disposed(session: Session) {
    discard(session)
    automatic.delete(session)
  }
  return { issue, verify, completed, discard, disposed }
}
