import { z } from 'zod'
import { editDiff, learningAllowed } from '../core/memory.ts'
import { buildB3, parseB3 } from '../core/prompts/b3.ts'
import { redact } from '../core/redact.ts'
import type { SessionEvent } from '../core/session.ts'
import { LIMITS, RequestKeySchema, type FeedbackEvent, type FeedbackRequest, type Outcome,
  type RequestKey, type SettingsSnapshot } from '../shared/contracts.ts'
import { digest } from './cache.ts'
import type { Host, Session } from './dsh.ts'
import { checkOwner, workspaceId } from './history.ts'
import { identifier, reject } from './http.ts'
import type { createMemory } from './memory.ts'
import { prepare, routeFor } from './models.ts'
import type { createSettings } from './settings.ts'
import type { createStats } from './stats.ts'

export const feedbackSchema = RequestKeySchema.extend({
  requestId: identifier, viewId: identifier, sessionId: identifier, turnId: identifier, policyRev: identifier,
  index: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  action: z.enum(['shown', 'accept', 'partial', 'dismiss', 'ignore']),
})

type Sample = {
  key: RequestKey
  session: Session
  seq: number
  workspace: string | null
  candidates: { hash: string; redacted?: string }[]
  draftLength: number
  shown: boolean | 'recording'
  accepted?: number
  expires: number
}

// Aggregate statistics do not confer a learning grant. Only the short-lived
// association has access to the original six-field key, never the public summary.
export function createTracker(onOutcome: (sample: Sample, event: FeedbackEvent) => void,
  record?: ReturnType<typeof createStats>['record']) {
  const issued = new Map<string, Sample>()
  let pending = 0
  const outcomes = { accepted_verbatim: 0, accepted_edited: 0, partial_accepted: 0, dismissed_or_ignored: 0 }
  const summary = () => ({ pending, outcomes: { ...outcomes } as Readonly<typeof outcomes> }) as const

  function register(key: RequestKey, session: Session, workspace: string | null, learn: boolean, draft = '') {
    const sample: Sample = { key, session, workspace, seq: session.seq, candidates: [], shown: false,
      draftLength: learn ? redact(draft).length : 0, expires: Date.now() + 600_000 }
    let started = false
    return (text: string) => {
      if (!started) {
        started = true
        if (issued.has(key.requestId)) {
          // Ambiguous replay must not be interpreted against the first candidate.
          issued.delete(key.requestId)
          return
        }
        for (const [id, stale] of issued) if (stale.expires <= Date.now()) issued.delete(id)
        if (issued.size >= 256) issued.delete(issued.keys().next().value!)
        issued.set(key.requestId, sample)
      }
      if (issued.get(key.requestId) !== sample) return
      sample.candidates.push({ hash: digest(text), ...learn && { redacted: redact(text) } })
    }
  }

  function finish(sample: Sample, outcome: Outcome, diff?: string) {
    const { requestId } = sample.key
    issued.delete(requestId)
    outcomes[outcome]++
    pending--
    const saved = record?.(requestId, outcome)
    // Statistics are independent of optional learning, even if the policy is being replaced.
    try {
      onOutcome(sample, { requestId, at: new Date().toISOString(), outcome, ...diff && { redactedDiff: diff } })
    } catch {
      // Drop the sample for learning. Never propagate project or policy errors into the chat.
    }
    return saved ?? true
  }

  function report(request: FeedbackRequest, session: Session, workspace: string | null) {
    const { requestId, action, index } = request
    const s = issued.get(requestId)
    if (!s || s.session !== session || s.workspace !== workspace || s.seq !== session.seq ||
        s.expires <= Date.now() || !s.candidates[index] ||
        Object.keys(s.key).some(k => s.key[k as keyof RequestKey] !== request[k as keyof RequestKey])) return false
    if (action === 'shown') {
      if (s.shown) return false
      s.shown = 'recording'
      // An ID already persisted by another mount must never claim its pending outcome.
      const confirm = (saved: boolean) => {
        if (!saved || issued.get(requestId) !== s) return false
        s.shown = true
        pending++
        return true
      }
      return record ? record(requestId, null).then(confirm) : confirm(true)
    }
    if (s.shown !== true) return false
    if (action === 'partial') return finish(s, 'partial_accepted')
    else if (s.accepted !== undefined) return false
    else if (action === 'accept') s.accepted = index
    else return finish(s, 'dismissed_or_ignored')
    return true
  }

  function message(session: Session, event: SessionEvent, workspace: string | null) {
    if (event.type !== 'user/message' || event.data.source?.kind !== 'user' || !Number.isSafeInteger(event.seq)) return
    const matches: Sample[] = []
    for (const s of issued.values()) {
      if (s.session !== session || event.seq < s.seq) continue
      issued.delete(s.key.requestId)
      if (s.accepted !== undefined && s.workspace === workspace && s.expires > Date.now()) matches.push(s)
    }
    // One actual message cannot reliably settle two accepted suggestions.
    if (matches.length !== 1 || !Array.isArray(event.data.content)) return
    const text = event.data.content.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text).join('')
    if (!text.trim()) return
    const s = matches[0]!
    const candidate = s.candidates[s.accepted!]!
    // A rewritten draft prefix might otherwise be persisted as the removed side of an edit.
    const saved = candidate.hash === digest(text) ? finish(s, 'accepted_verbatim')
      : finish(s, 'accepted_edited', candidate.redacted && editDiff(candidate.redacted, text, s.draftLength))
    // There is no HTTP caller for a real session event. Keep the persisted sample pending on failure.
    if (saved instanceof Promise) void saved.catch(() => {})
  }

  function discard(session?: Session) {
    for (const [id, sample] of issued) if (!session || session === sample.session) issued.delete(id)
  }
  return { register, report, message, summary, discard }
}

type Task = {
  inFlight: boolean
  session: Session
  controller: AbortController
  ready: boolean
  timer?: ReturnType<typeof setTimeout>
}

export function createFeedback(ctx: Host, settings: ReturnType<typeof createSettings>,
  memory: ReturnType<typeof createMemory>, busy: () => boolean, stats: ReturnType<typeof createStats>) {
  const tasks = new Map<string, Task>()
  const running = new WeakSet<Session>()

  function cancel(session?: Session, inFlightOnly = false) {
    for (const [workspace, task] of tasks) {
      if (session && task.session !== session) continue
      if (inFlightOnly && !task.inFlight) continue
      clearTimeout(task.timer)
      task.controller.abort()
      tasks.delete(workspace)
    }
  }

  async function distill(task: Task, workspace: string, snapshot: SettingsSnapshot) {
    const { session, controller } = task
    const { signal } = controller
    const { config, policyRev } = snapshot
    const { privacy, local, line } = config
    if (!learningAllowed(config) || !privacy.permissions.feedbackToModel ||
        !(privacy.permissions.projectPreferences || privacy.permissions.globalPreferences)) return
    const route = routeFor(ctx, session, config)
    const guard = () => {
      signal.throwIfAborted()
      checkOwner(ctx, session, workspace)
      if (settings.snapshot().policyRev !== policyRev || running.has(session)) reject('stale')
      const current = routeFor(ctx, session, config)
      if (current.provider !== route.provider || current.model !== route.model) reject('stale')
    }
    await stats.check()
    guard()
    const batch = await memory.batch(workspace, snapshot)
    if (!batch) return
    guard()
    const custom = line.performance === 'custom' ? local.custom : undefined
    const { call, inputTokens } = await prepare(ctx, route, privacy, { maxTokens: custom?.outputTokens ?? 800 },
      custom?.inputTokens ?? 6000, signal)
    guard()
    const prompt = buildB3(digest({ ...settings.partition, workspaceId: workspace }), batch.visible, batch.edits, inputTokens)
    if (!prompt) return
    await stats.check()
    guard()
    let text = ''
    for await (const chunk of call.stream({
      ...call.config, system: prompt.system, signal,
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt.text }] }],
    })) {
      guard()
      if (chunk.type === 'text-delta') {
        if (typeof chunk.text !== 'string' || text.length + chunk.text.length > 16384) return
        text += chunk.text
      } else if (chunk.type === 'finish') {
        if (chunk.reason?.kind !== 'stop') return
        // Publishing a policy change invalidates previous predictions. Give a
        // foreground request priority, even if it started during inference.
        await memory.publish(workspace, snapshot, signal, () => {
          guard()
          if (busy()) reject('stale')
        }, batch, parseB3(text))
        return
      }
    }
  }

  function schedule(task: Task, workspace: string, snapshot: SettingsSnapshot) {
    if (task.controller.signal.aborted || running.has(task.session)) return
    clearTimeout(task.timer)
    task.timer = setTimeout(() => {
      delete task.timer
      if (running.has(task.session)) return
      if (busy()) return schedule(task, workspace, snapshot)
      task.inFlight = true
      const { line, local } = snapshot.config
      const deadline = line.performance === 'custom' ? local.custom.timeoutMs : LIMITS.timeoutMs
      task.timer = setTimeout(() => cancel(task.session), deadline)
      void distill(task, workspace, snapshot).catch(() => {}).finally(() => {
        clearTimeout(task.timer)
        if (tasks.get(workspace) === task) tasks.delete(workspace)
      })
    }, 1000)
  }

  const tracker = createTracker(({ session, workspace, key }, event) => {
    const snapshot = settings.snapshot()
    if (!workspace || snapshot.policyRev !== key.policyRev || !learningAllowed(snapshot.config)) return
    const old = tasks.get(workspace)
    if (old) cancel(old.session)
    const task: Task = { inFlight: false, session, controller: new AbortController(), ready: false }
    tasks.set(workspace, task)
    void memory.record(session, workspace, key.policyRev, event).then(ready => {
      if (tasks.get(workspace) !== task) return
      task.ready = ready && snapshot.config.privacy.permissions.feedbackToModel
      if (task.ready) schedule(task, workspace, snapshot)
      else tasks.delete(workspace)
    }).catch(() => { if (tasks.get(workspace) === task) tasks.delete(workspace) })
  }, stats.record)

  function event(session: Session, event: SessionEvent) {
    if (event.type === 'turn/start') {
      running.add(session)
      // Keep a queued idle batch, but a running call cannot span another turn.
      cancel(session, true)
    }
    if (event.type === 'turn/end') {
      running.delete(session)
      for (const [workspace, task] of tasks) {
        if (task.session === session && task.ready && !task.timer) schedule(task, workspace, settings.snapshot())
      }
    }
    if (event.type === 'user/message' && event.data.source?.kind === 'user') {
      tracker.message(session, event, workspaceId(ctx, session.id))
    }
  }
  function invalidate(session?: Session) {
    cancel(session)
    tracker.discard(session)
  }
  return { register: tracker.register, report: tracker.report, summary: tracker.summary, event, invalidate, cancel }
}
