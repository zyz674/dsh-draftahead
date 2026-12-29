import assert from 'node:assert/strict'
import test from 'node:test'
import { PredictionFrameSchema } from '../../src/shared/contracts.ts'
import { delta, fails, fixture, forever, frames, mainModel, ok, provider, stop, suggestion } from './fixture.mjs'

test('draft permissions are independent, including for manual requests and old keys after revocation', async t => {
  const f = await fixture(t)
  let snapshot = await f.enableDraft({ nextMessage: false })
  const input = await f.draft('测试', 'manual')
  for (const [section, field] of [
    ['line', 'draftContinuation'], ['privacy', 'draft'], ['line', 'enabled'], ['privacy', 'sessionContext'],
  ]) {
    const set = allowed => f.write(snapshot, section, section === 'line'
      ? { [field]: allowed }
      : { permissions: { ...snapshot.config.privacy.permissions, [field]: allowed } })
    snapshot = await ok(set(false))
    const response = await f.post('predict', { ...input, policyRev: snapshot.policyRev })
    assert.equal(response.status, 403)
    await fails(response, 'forbidden')
    if (field === 'draft' || field === 'draftContinuation') {
      let reads = 0
      const original = f.session.readEvents
      f.session.readEvents = (...args) => { reads++; return original(...args) }
      await fails(f.turn('idle'), 'forbidden')
      assert.equal(reads, 0)
      f.session.readEvents = original
    }
    snapshot = await ok(set(true))
  }
  await fails(f.post('predict', input), 'stale')
  assert.equal(f.state.prepared.length, 0)
  await frames(f.post('predict', await f.draft('一', 'manual')))
  assert.equal(f.state.calls.length, 1)
})

test('pause counts graphemes, manual admits a single one, and neither sends whitespace-only text', async t => {
  const f = await fixture(t)
  await f.enableDraft()
  for (const [text, trigger] of [
    ['👩🏽‍💻 e\u0301\n　', 'pause'], ['  \n', 'pause'], ['\t', 'manual'], ['', 'manual'], ['x\uD800', 'manual'],
  ]) {
    await fails(f.post('predict', await f.draft(text, trigger)), 'invalid')
  }
  assert.equal(f.state.prepared.length, 0)
  for (const [text, trigger, language] of [
    ['👩🏽‍💻 e\u0301\n　中 ', 'pause', 'zh'], [' 👩🏽‍💻 ', 'manual', 'und'], ['check the', 'pause', 'en'],
  ]) {
    await frames(f.post('predict', await f.draft(text, trigger)))
    const prompt = f.state.calls.at(-1).messages[0].content[0].text
    assert.ok(prompt.includes('<draft>' + text + '</draft>'))
    assert.ok(prompt.includes('user_language="' + language + '"'))
  }
  assert.equal(f.state.calls.length, 3)
})

test('only a stable idle snapshot can continue a draft, including around compaction and missed events', async t => {
  const f = await fixture(t)
  await f.enableDraft()
  const empty = await f.draft('先分析')
  f.start()
  await fails(f.post('predict', empty), 'stale')
  await fails(f.turn('idle'), 'unavailable')
  const running = await ok(f.turn('running'))
  await fails(f.post('predict', await f.draft('先分析', 'manual', running)), 'forbidden')
  f.end()
  const latest = await ok(f.turn('latest_completed'))
  await fails(f.post('predict', await f.draft('先分析', 'manual', latest)), 'forbidden')
  const old = await f.draft('先分析')
  f.append('assistant/attempt', {})
  await fails(f.post('predict', old), 'stale')
  const newer = await f.draft('先分析')
  f.events.push({ type: 'turn/start', data: { turn: 2 }, seq: f.events.length })
  await fails(f.post('predict', newer), 'stale')
  f.append('compaction/start', { turn: 2 })
  await fails(f.turn('idle'), 'unavailable')
  f.append('compaction/end', { turn: 2 })
  await fails(f.turn('idle'), 'unavailable')
  assert.equal(f.state.prepared.length, 0)
  f.end(2)
  await frames(f.post('predict', await f.draft('先分析')))
  assert.doesNotMatch(JSON.stringify(f.state.calls[0]), /只读，先不要修改/)
})

test('B2 streams the first complete suffix before the others, preserving spaces, privacy and a read-only call', async t => {
  const f = await fixture(t)
  await f.enableDraft()
  f.start()
  f.end()
  const gate = Promise.withResolvers()
  f.state.stream = async function *() {
    yield delta('{"c":" login')
    yield delta(' flow  "}\n')
    await gate.promise
    yield delta('{"c":"the authorization checks"}\n{"c":" missing tests"}')
    yield stop
  }
  const input = await f.draft('  sk-example\ncheck the')
  const { draft, trigger, mode, ...key } = input
  const response = await f.post('predict', input)
  const reader = response.body.getReader()
  const read = async () => PredictionFrameSchema.parse(JSON.parse(new TextDecoder().decode((await reader.read()).value)))
  assert.deepEqual(await read(), { ...key, type: 'candidate', index: 0, text: ' login flow  ' })
  gate.resolve()
  assert.deepEqual(await read(), { ...key, type: 'candidate', index: 1, text: ' authorization checks' })
  assert.deepEqual(await read(), { ...key, type: 'candidate', index: 2, text: ' missing tests' })
  assert.deepEqual(await read(), { ...key, type: 'done', count: 3 })
  assert.equal((await reader.read()).done, true)
  const call = f.state.calls[0]
  assert.equal(call.reasoningEffort, 'off')
  assert.equal(call.signal, f.state.prepared[0].signal)
  assert.match(call.messages[0].content[0].text, /只读，先不要修改[\s\S]*mode="draft_continuation"[\s\S]*<draft>  \[REDACTED_SECRET\]\ncheck the<\/draft>/)
  assert.doesNotMatch(JSON.stringify(call), /sk-private|sk-example|internal|tools|toolHistory|sessionId|apiKey/)
})

test('fixed routing ignores the active selection, still checks authorization and adapter semantics', async t => {
  const f = await fixture(t)
  const route = { kind: 'fixed', provider: 'deepseek-account', model: 'lite' }
  const target = { provider: route.provider, model: route.model }
  await f.enableDraft({ route })
  f.state.current = undefined
  await fails(f.post('predict', await f.draft('请解释')), 'provider_unauthorized', target)
  assert.equal(f.state.prepared.length, 0)
  const grant = await f.read()
  await ok(f.write(grant, 'privacy', { authorizedProviders: [target.provider] }))
  await frames(f.post('predict', await f.draft('请解释')))
  const call = f.state.calls[0]
  assert.deepEqual([call.provider, call.model, call.reasoningEffort], [target.provider, 'lite', 'off'])
  const info = f.state.info
  for (const mismatch of [{ id: 'unexpected' }, { provider }, { reasoning: { efforts: [{ id: 'high' }] } }]) {
    f.state.info = (...args) => ({ ...info(...args), ...mismatch })
    await fails(f.post('predict', await f.draft('请解释')), 'reasoning_unconfirmed', target)
  }
  assert.equal(f.state.calls.length, 1)
})

test('fast, balanced, quality and custom respect round counts, candidate limits, output and temperature', async t => {
  const f = await fixture(t)
  let snapshot = await f.enableDraft()
  for (let n = 1; n <= 9; n++) { f.start(n); f.end(n) }
  const custom = { inputTokens: 1800, outputTokens: 77, temperature: 0, timeoutMs: 2500 }
  snapshot = await ok(f.write(snapshot, 'local', { custom }))
  for (const [performance, maxCandidates, limit, output, rounds] of [
    ['fast', 3, 2, 120, 2], ['balanced', 3, 3, 200, 6], ['quality', 3, 3, 260, 9], ['custom', 1, 1, 77, 6],
  ]) {
    snapshot = await ok(f.write(snapshot, 'line', { performance, maxCandidates }))
    await frames(f.post('predict', await f.draft('请解释')))
    const call = f.state.calls.at(-1)
    assert.equal(call.model, mainModel.model)
    assert.equal(call.maxTokens, output)
    assert.equal(call.temperature, performance === 'custom' ? 0 : undefined)
    assert.ok(call.system.includes('Predict 0 to ' + limit))
    const text = call.messages[0].content[0].text
    assert.ok(text.includes('max_candidates="' + limit + '"'))
    assert.equal(text.match(/assistant: /g).length, rounds)
  }
  for (const changes of [
    { inputTokens: 0 }, { outputTokens: 1.5 }, { timeoutMs: 0 }, { timeoutMs: 5001 }, { temperature: '0' },
  ]) await fails(f.write(snapshot, 'local', { custom: { ...custom, ...changes } }), 'invalid')
  for (const route of [{ kind: 'fixed', provider, model: ' ' }, { kind: 'fixed', model: 'lite' },
    { kind: 'follow_session', provider }]) await fails(f.write(snapshot, 'line', { route }), 'invalid')
  await ok(f.write(snapshot, 'local', { custom: { ...custom, inputTokens: 10 } }))
  await fails(f.post('predict', await f.draft('请解释')), 'unavailable')
  assert.equal(f.state.calls.length, 4)
})

test('each preset enforces its own input budget and rejects excess candidate lines', async t => {
  const f = await fixture(t)
  let snapshot = await f.enableDraft()
  for (const [performance, input, limit] of [['fast', 1500, 2], ['balanced', 3500, 3], ['quality', 6000, 3]]) {
    snapshot = await ok(f.write(snapshot, 'line', { performance }))
    const before = f.state.calls.length
    const fits = '中'.repeat((input - 700) / 2)
    await frames(f.post('predict', await f.draft(fits)))
    assert.ok(f.state.calls.at(-1).messages[0].content[0].text.includes('<draft>' + fits + '</draft>'))
    await fails(f.post('predict', await f.draft('中'.repeat(input / 2))), 'unavailable')
    assert.equal(f.state.calls.length, before + 1)
    f.state.stream = async function *() {
      for (let i = 0; i <= limit; i++) yield delta(JSON.stringify({ c: String(i) }) + '\n')
      yield stop
    }
    const result = await frames(f.post('predict', await f.draft('请检查')))
    assert.equal(result.length, limit + 1)
    assert.equal(result.at(-1).code, 'invalid_stream')
    f.state.stream = async function *() { yield suggestion; yield stop }
  }
})

test('custom intersects the exact model context and output, refuses control drift or an unusable model', async t => {
  const f = await fixture(t)
  const snapshot = await f.enableDraft({ performance: 'custom' })
  const custom = { inputTokens: 5000, outputTokens: 400, temperature: 0.4, timeoutMs: 5000 }
  await ok(f.write(snapshot, 'local', { custom }))
  const info = f.state.info
  let contextWindow = 1300
  f.state.info = (...args) => ({ ...info(...args), context: { contextWindow }, defaultMaxTokens: 90 })
  await frames(f.post('predict', await f.draft('请解释')))
  assert.equal(f.state.calls[0].maxTokens, 90)
  assert.equal(f.state.calls[0].temperature, 0.4)
  await fails(f.post('predict', await f.draft('字'.repeat(700))), 'unavailable')
  contextWindow = 80
  await fails(f.post('predict', await f.draft('请解释')), 'unavailable')
  f.state.info = (...args) => ({ ...info(...args), inputModalities: ['image'] })
  await fails(f.post('predict', await f.draft('请解释')), 'unavailable')
  f.state.info = info
  const prepare = f.ctx.llm.prepareCall
  f.ctx.llm.prepareCall = async (...args) => {
    const call = await prepare(...args)
    return { ...call, config: { ...call.config, temperature: 0.5 } }
  }
  await fails(f.post('predict', await f.draft('请解释')), 'unavailable')
  assert.equal(f.state.calls.length, 1)
})

test('draft timeout and replacement abort the actual upstream without caching a partial response', async t => {
  const f = await fixture(t)
  const snapshot = await f.enableDraft({ performance: 'custom' })
  await ok(f.write(snapshot, 'local', { custom: { ...snapshot.config.local.custom, timeoutMs: 300 } }))
  const input = await f.draft('请检查')
  f.state.stream = async function *() { yield suggestion; await forever }
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const first = await f.post('predict', input)
  const second = await f.post('predict', { ...input, requestId: 'second' })
  assert.equal(f.state.calls[0].signal.aborted, true)
  assert.equal((await frames(first)).at(-1).code, 'stale')
  const signal = f.state.calls[1].signal
  t.mock.timers.tick(299)
  assert.equal(signal.aborted, false)
  t.mock.timers.tick(1)
  assert.equal(signal.aborted, true)
  assert.equal((await frames(second)).at(-1).code, 'timeout')
  f.state.stream = async function *() { yield suggestion; yield stop }
  await frames(f.post('predict', { ...input, requestId: 'retry' }))
  assert.equal(f.state.calls.length, 3)
})
