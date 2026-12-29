import assert from 'node:assert/strict'
import test from 'node:test'
import { ConfigSchema, PredictionFrameSchema } from '../../src/shared/contracts.ts'
import { delta, fails, fixture, frames, mainModel, ok, provider, stop, suggestion } from './fixture.mjs'

test('current review-only constraints suppress explicit approval or execution in B1 and B2 before streaming', async t => {
  const f = await fixture(t)
  await f.enableDraft()
  f.state.stream = async function *() {
    yield delta('{"c":"直接修复并提交。"}\n{"c":"Go ahead and deploy."}\n{"c":"先解释原因，暂时不要改代码。"}\n')
    yield stop
  }
  for (const input of [f.manual, () => f.draft('先讨论方案')]) {
    const stream = await frames(f.post('predict', await input()))
    assert.deepEqual(stream.map(e => e.type), ['candidate', 'done'])
    assert.equal(stream[0].text, '先解释原因，暂时不要改代码。')
    assert.equal(stream[0].index, 0)
  }
})

test('manual-only and idle anchors cannot trigger automatic prediction, unauthorized drafts do not dispatch', async t => {
  const f = await fixture(t)
  await f.authorize()
  await fails(f.turn('idle'), 'forbidden')
  await f.enableDraft()
  const idle = await ok(f.turn('idle'))
  await fails(f.post('predict', f.input(idle)), 'forbidden')
  await f.authorize({ permissions: { ...(await f.read()).config.privacy.permissions, draft: false } })
  await fails(f.post('predict', { ...f.input(idle), mode: 'draft_continuation', draft: 'draft' }), 'forbidden')
  await fails(f.turn('latest_completed'), 'unavailable')
  const input = await f.manual()
  await fails(f.post('predict', { ...input, trigger: 'completed' }), 'forbidden')
  await fails(f.post('predict', { ...input, mode: 'draft_continuation', draft: 'draft' }), 'forbidden')
  await fails(f.post('predict', { ...input, viewId: 'other' }), 'stale')
  await fails(f.post('predict', { ...input, sessionId: 'missing' }), 'unavailable')
  assert.equal(f.state.prepared.length, 0)
  assert.deepEqual((await frames(f.post('predict', input))).map(e => e.type), ['candidate', 'done'])
})

test('automatic prediction requires live start and same completed turn and atomically claims across windows', async t => {
  const f = await fixture(t)
  await f.enableDraft()
  f.start()
  await fails(f.turn('idle'), 'unavailable')
  await fails(f.turn('latest_completed'), 'unavailable')
  const anchors = await Promise.all(['a', 'b'].map(view => ok(f.turn('running', view))))
  await fails(f.post('predict', f.input(anchors[0], 'completed')), 'unavailable')
  f.end()
  await fails(f.turn('running', 'other'), 'unavailable')
  const responses = await Promise.all(anchors.map(a => f.post('predict', f.input(a, 'completed'))))
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409])
  await fails(responses.find(r => !r.ok), 'stale')
  await frames(responses.find(r => r.ok))
  assert.equal(f.state.prepared.length, 1)
  assert.equal(f.state.calls.length, 1)
  await frames(f.post('predict', f.input(anchors[0], 'manual')))
  assert.equal(f.state.calls.length, 2)
  f.start(2)
  f.end(2)
  await fails(f.post('predict', f.input(anchors[1], 'completed')), 'stale')
})

test('reject failed, interrupted, missing-reply, inherited and seed turns, never fall back to an older success', async t => {
  const f = await fixture(t)
  await f.authorize()
  f.start()
  f.end()
  f.session.firstLiveSeq = f.events.length
  await fails(f.turn('latest_completed'), 'unavailable')
  f.session.firstLiveSeq = 0
  f.session.inheritedEventCount = f.events.length
  await fails(f.turn('latest_completed'), 'unavailable')
  f.start(2)
  f.end(2, 'aborted')
  await fails(f.turn('latest_completed'), 'unavailable')
  f.start(3)
  const anchor = await ok(f.turn('running'))
  f.end(3, 'completed', true)
  await fails(f.post('predict', f.input(anchor, 'completed')), 'unavailable')
  f.start(4)
  f.append('assistant/attempt', { turn: 4 })
  f.append('turn/end', { turn: 4, reason: { kind: 'completed' } })
  await fails(f.turn('latest_completed'), 'unavailable')
  assert.equal(f.state.prepared.length, 0)
})

test('session replacement and successor turn invalidate anchors even if notification was missed', async t => {
  const f = await fixture(t)
  await f.authorize()
  const input = await f.manual()
  f.state.session = { ...f.session }
  await fails(f.post('predict', input), 'stale')
  f.state.session = f.session
  f.events.push({ seq: f.events.length, type: 'turn/start', data: { turn: 2 } })
  await fails(f.post('predict', input), 'unavailable')
  assert.equal(f.state.prepared.length, 0)
})

test('authorization is checked against the live selection, errors include only the original route', async t => {
  const f = await fixture(t)
  const input = await f.manual()
  await fails(f.post('predict', input), 'provider_unauthorized', mainModel)
  assert.equal(f.state.prepared.length, 0)
  await f.authorize()
  const changed = await f.manual()
  f.state.current = { provider: 'other', model: 'new', apiKey: 'sk-private' }
  await fails(f.post('predict', changed), 'provider_unauthorized', { provider: 'other', model: 'new' })
  assert.equal(f.state.prepared.length, 0)
  f.state.current = mainModel
  f.state.info = (provider, id) => ({ provider, id, reasoning: { efforts: [{ id: 'low' }] } })
  await fails(f.post('predict', changed), 'reasoning_unconfirmed', mainModel)
  f.state.info = (provider, id) => ({ provider, id })
  await fails(f.post('predict', changed), 'reasoning_unconfirmed', mainModel)
  assert.equal(f.state.calls.length, 0)
})

test('models projects three reasoning states without leaking provider objects or trusting generic off', async t => {
  const f = await fixture(t)
  f.ctx.llm.listProviders = () => [provider, 'openai', 'other'].map(id => ({ id }))
  f.ctx.llm.listModels = async p => [f.state.info(p, p === 'openai' ? 'gpt-4.1-mini' : 'primary')]
  f.ctx.llm.resolveModelInfo = async (p, id) => p === 'openai' ? { provider: p, id } : f.state.info(p, id)
  const choices = [
    { ...mainModel, label: 'primary', reasoningOff: 'supported' },
    { provider: 'openai', model: 'gpt-4.1-mini', reasoningOff: 'none' },
    { provider: 'other', model: 'primary', label: 'primary', reasoningOff: 'unconfirmed' },
  ]
  assert.deepEqual(await ok(f.post('models', {})), { current: null, choices })
  assert.deepEqual(await ok(f.post('models', { sessionId: 'session' })), { current: choices[0], choices })
  f.state.session = { ...f.session }
  assert.equal((await ok(f.post('models', { sessionId: 'session' }))).current, null)
  f.state.session = f.session
  f.state.current = choices[2]
  await f.authorize({ authorizedProviders: ['other'] })
  await fails(f.post('predict', await f.manual()), 'reasoning_unconfirmed', { provider: 'other', model: 'primary' })
})

test('only one explicitly approved same-provider fallback, rechecked with fresh off effort', async t => {
  const f = await fixture(t)
  const info = f.state.info
  f.state.info = (p, id) => id === 'primary' ? { provider: p, id, reasoning: { efforts: [{ id: 'high' }] } } : info(p, id)
  const mapping = { provider, fromModel: 'primary', toModel: 'lite' }
  await f.authorize({ approvedFallbacks: [{ ...mapping, provider: 'other' }] })
  await fails(f.post('predict', await f.manual()), 'reasoning_unconfirmed', mainModel)
  await f.authorize({ approvedFallbacks: [mapping] })
  await frames(f.post('predict', await f.manual()))
  assert.deepEqual(f.state.prepared.map(item => item.config.model), ['primary', 'primary', 'lite'])
  assert.equal(f.state.calls.length, 1)
  const call = f.state.calls[0]
  assert.deepEqual([call.provider, call.model, call.reasoningEffort], [provider, 'lite', 'off'])
  f.state.info = (provider, id) => ({ provider, id })
  await fails(f.post('predict', await f.manual()), 'reasoning_unconfirmed', mainModel)
  assert.equal(f.state.calls.length, 1)
})

test('explicit verified non-reasoning route omits effort, prepared config drift cannot dispatch', async t => {
  const f = await fixture(t)
  f.state.current = { provider: 'openai', model: 'gpt-4.1-mini' }
  f.state.info = (provider, id) => ({ provider, id })
  await f.authorize({ authorizedProviders: ['openai'] })
  await frames(f.post('predict', await f.manual()))
  assert.equal('reasoningEffort' in f.state.calls[0], false)
  const original = f.ctx.llm.prepareCall
  f.ctx.llm.prepareCall = async (...args) => {
    const call = await original(...args)
    return { ...call, config: { ...call.config, provider: 'another' } }
  }
  await fails(f.post('predict', await f.manual()), 'unavailable')
  assert.equal(f.state.calls.length, 1)
})

test('first candidate is visible before stream completion, full request keys, no tool or reasoning text', async t => {
  const f = await fixture(t)
  const snapshot = await f.authorize()
  ConfigSchema.parse(snapshot.config)
  const gate = Promise.withResolvers()
  f.state.stream = async function *() {
    yield { type: 'reasoning-delta', text: 'ignored' }
    yield { type: 'tool-call-delta', name: 'never-run' }
    yield delta('{"c":"先解')
    yield delta('释一下原因。"}\r\n')
    yield { type: 'block-end', block: suggestion }
    await gate.promise
    yield delta('{"c":"如何复现？"}\n')
    yield { type: 'usage', usage: {} }
    yield stop
  }
  const input = await f.manual()
  const { mode, trigger, ...key } = input
  const response = await f.post('predict', input)
  const reader = response.body.getReader()
  const read = async () => PredictionFrameSchema.parse(JSON.parse(new TextDecoder().decode((await reader.read()).value)))
  assert.deepEqual(await read(), { ...key, type: 'candidate', index: 0, text: '先解释一下原因。' })
  gate.resolve()
  assert.deepEqual(await read(), { ...key, type: 'candidate', index: 1, text: '如何复现？' })
  assert.deepEqual(await read(), { ...key, type: 'done', count: 2 })
  assert.equal((await reader.read()).done, true)
  const call = f.state.calls[0]
  assert.equal(call.signal, f.state.prepared[0].signal)
  assert.equal(call.reasoningEffort, 'off')
  assert.equal(call.maxTokens, 200)
  assert.equal(call.messages.length, 1)
  assert.equal(call.messages[0].role, 'user')
  assert.match(call.messages[0].content[0].text, /只读，先不要修改。.*REDACTED_SECRET/)
  assert.doesNotMatch(JSON.stringify(call), /sk-private|internal|tools|toolHistory|sessionId|draft|apiKey/)
})

test('only stop can flush, none ends immediately and malformed streams get a single sanitized error', async t => {
  const f = await fixture(t)
  await f.authorize()
  let turn = 0
  const none = delta('{"none":true}\n')
  for (const [chunks, terminal] of [
    [[none, suggestion], 'none'],
    [[delta('{"c":"你可以回复：好的"}\n'), stop], 'none'],
    [[suggestion, none, stop], 'error'],
    [[delta('{"c":"完整但没换行"}'), stop], 'done'],
    [[delta('{"c":"残行'), stop], 'error'],
    [[suggestion], 'error'],
    [[delta('sk-private\n'), stop], 'error'],
    ...['max-tokens', 'tool-calls', 'aborted', 'error'].map(kind =>
      [[delta('{"c":"不能展示"}'), { type: 'finish', reason: { kind } }], 'error']),
  ]) {
    // A new completed turn ensures each broken upstream is actually exercised, even after a cached none.
    f.start(++turn)
    f.end(turn)
    f.state.stream = async function *() { yield* chunks }
    const result = await frames(f.post('predict', await f.manual()))
    assert.equal(f.state.calls.length, turn)
    assert.equal(result.at(-1).type, terminal)
    if (terminal === 'error') assert.equal(result.at(-1).code, 'invalid_stream')
    if (chunks[0] !== suggestion && terminal !== 'done') assert.equal(result.length, 1)
    assert.doesNotMatch(JSON.stringify(result), /sk-private/)
  }
  f.ctx.llm.prepareCall = async () => { throw new Error('sk-private') }
  await fails(f.post('predict', await f.manual()), 'unavailable')
})

test('a broken directory or lost off effort never silently becomes a verified model', async t => {
  const f = await fixture(t)
  f.ctx.llm.resolveModelInfo = async () => { throw new Error('private') }
  const { current } = await ok(f.post('models', { sessionId: 'session' }))
  assert.deepEqual(current, { ...mainModel, reasoningOff: 'unconfirmed' })
  f.ctx.llm.listModels = async () => { throw new Error('private') }
  assert.deepEqual(await ok(f.post('models', {})), { current: null, choices: [] })
  await f.authorize()
  const input = await f.manual()
  const prepare = f.ctx.llm.prepareCall
  f.ctx.llm.prepareCall = async (...args) => {
    const call = await prepare(...args)
    return { ...call, config: { ...call.config, reasoningEffort: 'low' } }
  }
  await fails(f.post('predict', input), 'reasoning_unconfirmed', mainModel)
  f.ctx.llm.prepareCall = async () => { throw Object.assign(new Error('private'), { code: 'UNSUPPORTED_REASONING_EFFORT' }) }
  await fails(f.post('predict', input), 'reasoning_unconfirmed', mainModel)
  assert.equal(f.state.calls.length, 0)
})

test('server settings bound candidate and token limits, prior calls count when enabling a budget', async t => {
  const f = await fixture(t)
  let snapshot = await f.authorize()
  snapshot = await ok(f.write(snapshot, 'line', { performance: 'fast', route: { kind: 'fixed', ...mainModel } }))
  f.state.current = undefined
  await frames(f.post('predict', await f.manual()))
  assert.equal(f.state.calls[0].maxTokens, 120)
  assert.match(f.state.calls[0].system, /predict 0 to 2 /)
  snapshot = await ok(f.write(snapshot, 'local', {
    custom: { inputTokens: 2000, outputTokens: 90, temperature: 0, timeoutMs: 1000 },
  }))
  snapshot = await ok(f.write(snapshot, 'line', { performance: 'custom', maxCandidates: 1 }))
  await frames(f.post('predict', await f.manual()))
  const call = f.state.calls[1]
  assert.deepEqual([call.maxTokens, call.temperature], [90, 0])
  assert.match(call.system, /predict 0 to 1 /)
  const limit = { requests: 1, tokens: null, amount: null }
  await ok(f.write(snapshot, 'local', { budget: { day: limit, month: limit, currency: 'CNY', alertFraction: null } }))
  await fails(f.post('predict', await f.manual()), 'budget_paused')
  assert.equal(f.state.calls.length, 2)
})
