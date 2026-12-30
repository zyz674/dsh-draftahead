import { z } from 'zod'
import { redact } from '../core/redact.ts'
import type { ModelChoice, ModelRef, DraftAheadConfig } from '../shared/contracts.ts'
import type { Controls, Host, ModelInfo, Session } from './dsh.ts'
import { identifier, Refusal, reject } from './http.ts'

export const modelsSchema = z.strictObject({ sessionId: identifier.optional() })

function currentModel(ctx: Host, session: Session): ModelRef | undefined {
  const agent = ctx.agents.get(session.id)
  if (agent?.session !== session) return
  const selection = agent.model.current()
  if (!selection || !identifier.safeParse(selection.provider).success || !identifier.safeParse(selection.model).success) return
  return { provider: selection.provider, model: selection.model }
}

function capability(route: ModelRef, info: ModelInfo): 'none' | 'unconfirmed' | { id: string } {
  if (info?.provider !== route.provider || info.id !== route.model) return 'unconfirmed'
  // 00 §3.4: only these DSH adapters are known to serialize thinking.disabled.
  // A generic pi-ai "off" may just omit the wire field.
  if (route.provider === 'deepseek-official' || route.provider === 'deepseek-account') {
    const efforts = info.reasoning?.efforts
    if (Array.isArray(efforts)) return efforts.find(e => e?.id === 'off') ?? 'unconfirmed'
  }
  // https://developers.openai.com/api/docs/models/gpt-4.1-mini
  if (route.provider === 'openai' && /^gpt-4\.1-mini(?:-2025-04-14)?$/.test(route.model)
      && info.reasoning === undefined) return 'none'
  return 'unconfirmed'
}

export async function listModels(ctx: Host, session: Session | undefined, signal: AbortSignal) {
  async function choice(route: ModelRef): Promise<ModelChoice> {
    signal.throwIfAborted()
    try {
      const info = await ctx.llm.resolveModelInfo(route.provider, route.model, signal)
      const label = info.name
      const state = capability(route, info)
      return {
        ...route, reasoningOff: typeof state === 'string' ? state : 'supported',
        ...(info.provider === route.provider && info.id === route.model && typeof label === 'string' &&
          label.trim() && label.length <= 160 && !/[\r\n]/.test(label) && redact(label) === label ? { label } : {}),
      }
    } catch {
      return { ...route, reasoningOff: 'unconfirmed' }
    }
  }
  const providers = ctx.llm.listProviders()
  const groups = await Promise.all(providers.map(async ({ id: provider }) => {
    if (!identifier.safeParse(provider).success) return []
    const group = []
    try {
      for (const model of await ctx.llm.listModels(provider)) {
        if (model.provider !== provider || !identifier.safeParse(model.id).success) continue
        group.push(await choice({ provider, model: model.id }))
      }
    } catch {
      signal.throwIfAborted()
    }
    return group
  }))
  const choices = groups.flat()
  const selected = session && currentModel(ctx, session)
  const current = selected
    ? choices.find(m => m.provider === selected.provider && m.model === selected.model) ?? await choice(selected)
    : null
  return { current, choices }
}

export function routeFor(ctx: Host, session: Session, config: DraftAheadConfig): ModelRef {
  const source = config.line.route
  const route = source.kind === 'fixed' ? { provider: source.provider, model: source.model } : currentModel(ctx, session)
  if (!route) reject('unavailable')
  if (!config.privacy.authorizedProviders.includes(route.provider)) {
    throw new Refusal({ code: 'provider_unauthorized', route })
  }
  return route
}

export async function prepare(ctx: Host, route: ModelRef, privacy: DraftAheadConfig['privacy'],
  controls: Controls & { maxTokens: number }, inputTokens: number, signal: AbortSignal) {
  async function attempt(target: ModelRef) {
    signal.throwIfAborted()
    let confirmed = false
    let effort: string | undefined
    let output = controls.maxTokens
    let input = inputTokens
    const call = await ctx.llm.prepareCall({ ...target, ...controls }, signal, (initial, info) => {
      const state = capability(target, info)
      if (state === 'unconfirmed') throw new Refusal({ code: 'reasoning_unconfirmed', route })
      if (info.inputModalities && !info.inputModalities.includes('text')) reject('unavailable')
      // 0.4.0-rc.1 LlmResolvedModelInfo: the window covers both input and output.
      // Conservatively respect the adapter's configured default even with an explicit cap.
      if (info.defaultMaxTokens !== undefined) output = Math.min(output, info.defaultMaxTokens)
      if (info.context) input = Math.min(input, info.context.contextWindow - output)
      if (![input, output].every(n => Number.isSafeInteger(n) && n > 0)) reject('unavailable')
      confirmed = true
      if (state === 'none') return { ...initial, maxTokens: output }
      effort = state.id
      return { ...initial, maxTokens: output, reasoningEffort: effort }
    }).catch(error => {
      if (error?.code === 'UNSUPPORTED_REASONING_EFFORT') throw new Refusal({ code: 'reasoning_unconfirmed', route })
      throw error
    })
    signal.throwIfAborted()
    if (call.config.provider !== target.provider || call.config.model !== target.model ||
        call.config.maxTokens !== output || call.config.temperature !== controls.temperature) reject('unavailable')
    if (!confirmed || call.config.reasoningEffort !== effort) {
      throw new Refusal({ code: 'reasoning_unconfirmed', route })
    }
    // Keep the adapter's receiver but only forward the controls verified above.
    const config = { provider: target.provider, model: target.model, maxTokens: output,
      ...controls.temperature !== undefined && { temperature: controls.temperature },
      ...effort !== undefined && { reasoningEffort: effort } }
    return { call: { config, stream: call.stream.bind(call) }, inputTokens: input }
  }

  try {
    return await attempt(route)
  } catch (error) {
    if (!(error instanceof Refusal && error.failure.code === 'reasoning_unconfirmed')) throw error
    const mapping = privacy.approvedFallbacks.find(f => f.provider === route.provider && f.fromModel === route.model)
    if (!mapping) throw error
    return attempt({ provider: route.provider, model: mapping.toModel })
  }
}
