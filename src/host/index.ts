import { LIMITS, PATHS } from '../shared/constants.ts'
import { PredictionRequestSchema, TurnRequestSchema, type NextCueConfig } from '../shared/contracts.ts'
import type { Host, Session } from './dsh.ts'
import { failure, identifier, json, parse, readBody, reject } from './http.ts'
import { listModels, modelsSchema, prepare, routeFor } from './models.ts'
import { predict } from './predict.ts'
import { createRequests } from './requests.ts'
import { createSettings, settingsSchema } from './settings.ts'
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
    timeout: custom?.timeoutMs ?? LIMITS.timeoutMs,
  }
}

export function apply(ctx: Host, config: Record<string, unknown> = {}) {
  ctx.inject(['connection', 'sessions', 'agents', 'llm'], scope => {
    const requests = createRequests()
    const turns = createTurns(scope)
    // The owning Loader entry belongs to the plugin, not the injected child fiber.
    const settings = createSettings(ctx, config, () => {
      turns.discard()
      requests.cancel()
    })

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
      const { config, policyRev } = settings.snapshot()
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
      // Phase 4 owns the budget ledger. Never spend against a configured limit without it.
      const budget = config.local.budget
      if (budget && [budget.day, budget.month].some(p => p.requests || p.tokens || p.amount)) reject('unavailable')
      const options = parameters(config)
      const { requestId, viewId, sessionId, turnId, draftRev } = data
      const key = { requestId, viewId, sessionId, turnId, draftRev, policyRev }
      if (data.trigger === 'manual') requests.cancel(undefined, viewId)
      return requests.run(request, options.timeout, session, viewId, async job => {
        const { signal } = job.controller
        const { context, seq } = await turns.completed(anchor, data.trigger === 'completed', signal, options.turns)
        signal.throwIfAborted()
        const route = routeFor(scope, session, config)
        const call = await prepare(scope, route, config.privacy, options.controls, signal)
        return predict(job, key, call, context, options.limit, options.inputTokens, () => {
          if (session.seq !== seq || scope.sessions.get(sessionId) !== session) return false
          const current = routeFor(scope, session, config)
          return current.provider === route.provider && current.model === route.model
        })
      })
    }

    scope.effect(() => scope.on('session/disposed', session => {
      turns.disposed(session)
      requests.cancel(session)
    }))
    scope.effect(() => scope.on('session/event', (session, event) => {
      if (event.type === 'turn/start' || event.type.startsWith('compaction/')) {
        turns.discard(session)
        requests.cancel(session)
      }
    }))
    for (const path of [PATHS.settings, PATHS.models, PATHS.turn, PATHS.predict]) {
      scope.effect(() => scope.connection.fetch.register({
        path, methods: ['POST'], requestBody: 'buffered',
        fetch: request => dispatch(path, request).catch(failure),
      }))
    }
    scope.effect(() => settings.dispose)
  })
}
