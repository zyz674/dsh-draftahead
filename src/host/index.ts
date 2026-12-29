import { buildB1 } from '../core/prompts/b1.ts'
import { buildB2 } from '../core/prompts/b2.ts'
import { learningAllowed } from '../core/memory.ts'
import { countEffectiveGraphemes } from '../shared/chunker.ts'
import { LIMITS, PATHS } from '../shared/constants.ts'
import { PredictionRequestSchema, TurnRequestSchema, type NextCueConfig } from '../shared/contracts.ts'
import { createCache, fingerprint } from './cache.ts'
import type { Host, Session } from './dsh.ts'
import { createFeedback, feedbackSchema } from './feedback.ts'
import { workspaceId } from './history.ts'
import { failure, identifier, json, parse, readBody, reject } from './http.ts'
import { createMemory, memorySchema } from './memory.ts'
import { listModels, modelsSchema, prepare, routeFor } from './models.ts'
import { predict } from './predict.ts'
import { createRequests } from './requests.ts'
import { createSettings, settingsSchema } from './settings.ts'
import { createStats, statsSchema } from './stats.ts'
import { createTurns } from './turns.ts'

export const name = 'dsh-nextcue'

function parameters({ line, local }: NextCueConfig) {
  const custom = line.performance === 'custom' ? local.custom : undefined
  const fast = line.performance === 'fast'
  const quality = line.performance === 'quality'
  return {
    limit: Math.min(line.maxCandidates, fast ? 2 : 3),
    turns: fast ? 2 : quality ? 12 : 6,
    inputTokens: custom?.inputTokens ?? (fast ? 1500 : quality ? 6000 : 3500),
    controls: {
      maxTokens: custom?.outputTokens ?? (fast ? 120 : quality ? 260 : 200),
      ...custom?.temperature != null && { temperature: custom.temperature },
    },
    timeout: Math.min(custom?.timeoutMs ?? LIMITS.timeoutMs, LIMITS.timeoutMs),
  }
}

export function apply(ctx: Host, config: Record<string, unknown> = {}) {
  ctx.inject(['connection', 'sessions', 'agents', 'llm'], scope => {
    const requests = createRequests()
    const turns = createTurns(scope)
    const cache = createCache()
    // The owning Loader entry belongs to the plugin, not the injected child fiber.
    const settings = createSettings(ctx, config, () => {
      cache.clear()
      turns.discard()
      requests.cancel()
      feedback.invalidate()
    })
    const memory = createMemory(scope, settings)
    const stats = createStats(settings, () => feedback.cancel())
    const feedback = createFeedback(scope, settings, memory, requests.busy, stats)

    function active(id: string): Session {
      const session = scope.sessions.get(id)
      if (session?.id !== id) reject('unavailable')
      return session
    }

    async function dispatch(path: string, request: Request): Promise<Response> {
      const input = await readBody(request, path)
      await settings.ready
      if (request.signal.aborted) reject('stale')
      if (path === PATHS.settings) return json(await settings.handle(parse(settingsSchema, input)))
      const snapshot = settings.snapshot()
      const { config, policyRev } = snapshot
      if (path === PATHS.stats) {
        return json(await stats.handle(parse(statsSchema, input), AbortSignal.any([settings.signal, request.signal])))
      }
      if (path === PATHS.memory) {
        const data = parse(memorySchema, input)
        if (data.op !== 'read' && data.policyRev === policyRev) feedback.cancel()
        return json(await memory.handle(data, AbortSignal.any([settings.signal, request.signal])))
      }
      if (path === PATHS.feedback) {
        const data = parse(feedbackSchema, input)
        if (data.policyRev !== policyRev) reject('stale')
        const session = active(data.sessionId)
        return json({ recorded: await feedback.report(data, session, workspaceId(scope, session.id)) })
      }
      if (path === PATHS.models) {
        const { sessionId } = parse(modelsSchema, input)
        const session = sessionId ? scope.sessions.get(sessionId) : undefined
        return requests.run(request, LIMITS.timeoutMs, session, undefined, async job =>
          json(await listModels(scope, session, job.controller.signal)))
      }

      const data = path === PATHS.turn ? parse(TurnRequestSchema, input) : parse(PredictionRequestSchema, input)
      parse(identifier, data.sessionId)
      parse(identifier, data.viewId)
      if (!config.line.enabled || !config.privacy.permissions.sessionContext) reject('forbidden')
      if (!config.line.nextMessage && ('phase' in data ? data.phase !== 'idle' : data.mode === 'next_message')) {
        reject('forbidden')
      }
      if ('phase' in data ? data.phase === 'idle' : data.mode === 'draft_continuation') {
        if (!config.line.draftContinuation || !config.privacy.permissions.draft) reject('forbidden')
      }
      if ('mode' in data && data.mode === 'draft_continuation') {
        if (/[\uD800-\uDFFF]/u.test(data.draft)) reject('invalid')
        if (data.trigger === 'pause' && countEffectiveGraphemes(data.draft) < LIMITS.minDraftChars) reject('invalid')
      }
      const session = active(data.sessionId)
      if ('phase' in data) {
        requests.cancel(undefined, data.viewId)
        return requests.run(request, LIMITS.timeoutMs, session, data.viewId, async job =>
          json(await turns.issue(session, data, policyRev, job.controller.signal)))
      }

      if (data.policyRev !== policyRev) reject('stale')
      parse(identifier, data.turnId)
      parse(identifier, data.requestId)
      const anchor = turns.verify(data, session)
      const options = parameters(config)
      const { requestId, viewId, sessionId, turnId, draftRev } = data
      const key = { requestId, viewId, sessionId, turnId, draftRev, policyRev }
      const partition = settings.partition
      if (!partition) reject('unavailable')
      if (data.trigger !== 'completed') requests.cancel(undefined, viewId)
      return requests.run(request, options.timeout, session, viewId, async job => {
        const { signal } = job.controller
        await stats.check()
        signal.throwIfAborted()
        const { context, seq } = await turns.resolve(anchor, data.trigger === 'completed', signal, options.turns)
        signal.throwIfAborted()
        const workspace = workspaceId(scope, sessionId)
        const route = routeFor(scope, session, config)
        const { call, inputTokens } = await prepare(scope, route, config.privacy, options.controls, options.inputTokens, signal)
        const material = await memory.material(session, workspace, snapshot, signal)
        const isCurrent = () => {
          if (signal.aborted || session.seq !== seq || scope.sessions.get(sessionId) !== session ||
              workspaceId(scope, sessionId) !== workspace || !turns.current(anchor) || !material.current()) return false
          const current = routeFor(scope, session, config)
          return current.provider === route.provider && current.model === route.model
        }
        if (!isCurrent()) reject('stale')
        const draft = data.mode === 'draft_continuation' ? data.draft : undefined
        const prompt = draft === undefined ? buildB1(context, options.limit, inputTokens, material.authorized)
          : buildB2(context, draft, options.limit, inputTokens, material.authorized)
        if (!prompt) reject('unavailable')
        const hash = fingerprint({
          ...partition, workspaceId: workspace, sessionId, turnId, anchorSeq: anchor.seq, seq, policyRev,
          historySources: material.sources,
          mode: data.mode, trigger: data.trigger, route, effective: call.config,
          limit: options.limit, turns: options.turns, inputTokens, timeout: options.timeout,
        }, prompt, draft)
        return predict(job, key, call, prompt, options.limit, draft, cache.entry(session, hash), isCurrent,
          feedback.register(key, session, workspace, !!workspace && learningAllowed(config)), stats)
      })
    }

    scope.effect(() => scope.on('session/disposed', session => {
      cache.clear(session)
      turns.disposed(session)
      requests.cancel(session)
      feedback.invalidate(session)
    }))
    scope.effect(() => scope.on('session/event', (session, event) => {
      // Optional learning must never propagate a storage or policy failure into DSH.
      try { feedback.event(session, event) } catch { feedback.invalidate(session) }
      if (event.type === 'turn/start' || event.type.startsWith('compaction/')) {
        if (event.type.startsWith('compaction/')) feedback.invalidate(session)
        cache.clear(session)
        turns.discard(session)
        requests.cancel(session)
      }
    }))
    for (const path of Object.values(PATHS)) {
      scope.effect(() => scope.connection.fetch.register({
        path, methods: ['POST'], requestBody: 'buffered',
        fetch: request => dispatch(path, request).catch(failure),
      }))
    }
    scope.effect(() => async () => {
      await settings.dispose()
      await memory.drain()
      await stats.drain()
    })
  })
}
