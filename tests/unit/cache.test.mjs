import assert from 'node:assert/strict'
import test from 'node:test'
import { createCache, fingerprint } from '../../src/host/cache.ts'
import { delta, fails, fixture, frames, headers, mainModel, ok, provider, stop, suggestion } from './fixture.mjs'

test('SHA-256 keys partition the full prediction identity and include the sanitized prompt', () => {
  const identity = {
    dataRoot: 'private/data', profile: 'default', workspaceId: null, sessionId: 's', turnId: 't', anchorSeq: 1,
    seq: 4, policyRev: 'p', historySources: ['allowed'], mode: 'draft_continuation', trigger: 'manual', route: mainModel,
    effective: { ...mainModel, reasoningEffort: 'off', maxTokens: 200 }, inputTokens: 3500, limit: 3, turns: 6, timeout: 5000,
  }
  const prompt = { system: 'B2', text: '<draft>[REDACTED_SECRET]</draft>' }
  const hash = fingerprint(identity, prompt, 'sk-a')
  assert.match(hash, /^[a-f0-9]{64}$/)
  assert.equal(hash, fingerprint(structuredClone(identity), prompt, 'sk-a'))
  for (const [key, value] of Object.entries(identity)) {
    const other = { ...identity, [key]: typeof value === 'number' ? value + 1 : 'different' }
    assert.notEqual(hash, fingerprint(other, prompt, 'sk-a'), key)
  }
  assert.notEqual(hash, fingerprint(identity, { ...prompt, text: 'changed' }, 'sk-a'))
  assert.notEqual(hash, fingerprint(identity, { ...prompt, system: 'changed' }, 'sk-a'))
  assert.notEqual(hash, fingerprint(identity, prompt, 'sk-b'))
})

test('per-session LRU refreshes on read, evicts the oldest and invalidates pending writers', () => {
  const cache = createCache(2)
  const a = { id: 's' }
  const b = { id: 's' }
  const entry = key => cache.entry(a, key)
  entry('first').save(['candidate'])
  entry('second').save([])
  assert.deepEqual(entry('first').hit, ['candidate'])
  entry('third').save([])
  assert.equal(entry('second').hit, undefined)
  assert.deepEqual(entry('third').hit, [])
  assert.equal(cache.entry(b, 'first').hit, undefined)
  cache.entry(b, 'first').save(['other'])
  const late = entry('first')
  cache.clear(a)
  late.save(['late'])
  assert.equal(entry('first').hit, undefined)
  assert.deepEqual(cache.entry(b, 'first').hit, ['other'])
  cache.clear()
  assert.equal(cache.entry(b, 'first').hit, undefined)
})

test('same idle snapshot replays only filtered suffixes on the new six-field key without a second stream', async t => {
  const f = await fixture(t)
  await f.enableDraft()
  f.state.stream = async function *() {
    yield delta('{"c":"项目的问题"}\n{"c":"的问题！"}\n{"c":" 需要怎么检查？ "}')
    yield stop
  }
  const first = await f.draft('检查这个项目')
  const result = await frames(f.post('predict', first))
  assert.deepEqual(result.map(e => e.text ?? e.count), ['的问题', ' 需要怎么检查？ ', 2])
  const second = { ...await f.draft(first.draft), draftRev: 20 }
  const { mode, trigger, draft, ...key } = second
  assert.notEqual(first.requestId, key.requestId)
  assert.deepEqual(await frames(f.post('predict', second)), [
    { ...key, type: 'candidate', index: 0, text: '的问题' },
    { ...key, type: 'candidate', index: 1, text: ' 需要怎么检查？ ' },
    { ...key, type: 'done', count: 2 },
  ])
  assert.equal(f.state.calls.length, 1)
  await fails(f.post('predict', second, { headers: { ...headers, origin: 'https://other.test' } }), 'forbidden')
  const info = f.state.info
  f.state.info = (provider, id) => ({ provider, id })
  await fails(f.post('predict', second), 'reasoning_unconfirmed', mainModel)
  f.state.info = info
  f.state.current = { provider: 'other', model: 'x' }
  await fails(f.post('predict', second), 'provider_unauthorized', f.state.current)
  assert.equal(f.state.calls.length, 1)
})

test('reissuing an unchanged idle anchor never extends its expiration or revives its cached result', async t => {
  const f = await fixture(t)
  await f.enableDraft()
  t.mock.timers.enable({ apis: ['Date'], now: 12345 })
  const first = await f.draft('请检查')
  await frames(f.post('predict', first))
  t.mock.timers.tick(599999)
  const last = await f.draft(first.draft)
  assert.equal(last.turnId, first.turnId)
  await frames(f.post('predict', last))
  assert.equal(f.state.calls.length, 1)
  t.mock.timers.tick(1)
  await fails(f.post('predict', last), 'stale')
  const fresh = await f.draft(first.draft)
  assert.notEqual(fresh.turnId, first.turnId)
  await frames(f.post('predict', fresh))
  assert.equal(f.state.calls.length, 2)
})

test('the whole-message cache also rebinds request keys without replaying automatic triggers', async t => {
  const f = await fixture(t)
  await f.authorize()
  const first = await f.manual()
  const original = await frames(f.post('predict', first))
  const next = await f.manual()
  const replay = await frames(f.post('predict', next))
  assert.deepEqual(replay, original.map(e => ({ ...e, requestId: next.requestId })))
  assert.equal(f.state.calls.length, 1)
  await fails(f.post('predict', { ...next, trigger: 'completed' }), 'forbidden')
})

test('none is immediate but cacheable only after a clean stop, including fully filtered output', async t => {
  const f = await fixture(t)
  await f.enableDraft()
  const gate = Promise.withResolvers()
  const stopped = Promise.withResolvers()
  f.state.stream = async function *() {
    try {
      yield delta('{"none":true}\n')
      await gate.promise
      yield stop
    } finally { stopped.resolve() }
  }
  const run = async text => frames(f.post('predict', await f.draft(text)))
  assert.equal((await run('请分析'))[0].type, 'none')
  gate.resolve()
  await stopped.promise
  assert.equal((await run('请分析'))[0].type, 'none')
  assert.equal(f.state.calls.length, 1)
  f.state.stream = async function *() { yield delta('{"c":"检查  "}\n{"c":"作为AI"}\n'); yield stop }
  for (let i = 0; i < 2; i++) assert.equal((await run('请检查'))[0].type, 'none')
  assert.equal(f.state.calls.length, 2)
})

test('errors, residue after none, non-stop finish and premature EOF never seed replay', async t => {
  const f = await fixture(t)
  await f.enableDraft()
  const none = delta('{"none":true}\n')
  const error = { type: 'finish', reason: { kind: 'error' } }
  for (const chunks of [
    [suggestion], [suggestion, error], [suggestion, delta('{"c":"incomplete'), stop], [suggestion, none, stop],
    [none], [none, error], [none, suggestion, stop], [delta('{"none":true}\n{"c":"extra"}\n'), stop],
  ]) {
    const before = f.state.calls.length
    f.state.stream = async function *() { yield* chunks }
    for (let i = 0; i < 2; i++) {
      const result = await frames(f.post('predict', await f.draft('请解释')))
      assert.equal(result.at(-1).type, chunks[0] === suggestion ? 'error' : 'none')
    }
    assert.equal(f.state.calls.length, before + 2)
  }
  f.state.stream = async function *() { yield suggestion; yield stop }
  assert.equal((await frames(f.post('predict', await f.draft('请解释')))).at(-1).type, 'done')
})

test('draft, workspace ownership, effective controls, route and session sequence isolate cache entries', async t => {
  const f = await fixture(t)
  await f.enableDraft()
  const run = async (expected, text = '检查这个项目') => {
    await frames(f.post('predict', await f.draft(text)))
    assert.equal(f.state.calls.length, expected)
  }
  await run(1)
  await run(1)
  await run(2, '检查这个项目 ')
  await run(3, '检查 sk-one')
  await run(4, '检查 sk-two')
  f.state.workspace = { id: 'project-a' }
  await run(5)
  f.state.workspace = { id: 'project-b' }
  await run(6)
  f.state.current = { provider, model: 'other' }
  await run(7)
  const info = f.state.info
  f.state.info = (...args) => ({ ...info(...args), defaultMaxTokens: 65 })
  await run(8)
  await run(8)
  f.append('assistant/attempt', {})
  await run(9)
  f.start()
  f.end()
  await run(10)
  await run(10)
})

test('policy, budget, compaction, session disposal and unload invalidate warm entries', async t => {
  const f = await fixture(t)
  let snapshot = await f.enableDraft()
  const input = await f.draft('请检查')
  await frames(f.post('predict', input))
  const run = async expected => {
    const request = await f.draft(input.draft)
    await frames(f.post('predict', request))
    assert.equal(f.state.calls.length, expected)
    return request
  }
  await run(1)
  const permissions = snapshot.config.privacy.permissions
  snapshot = await ok(f.write(snapshot, 'privacy', { permissions: { ...permissions, draft: false } }))
  await fails(f.post('predict', input), 'forbidden')
  snapshot = await ok(f.write(snapshot, 'privacy', { permissions }))
  await fails(f.post('predict', input), 'stale')
  await run(2)
  const day = { requests: 1, tokens: null, amount: null }
  snapshot = await ok(f.write(snapshot, 'local', { budget: { day, month: day, currency: 'CNY', alertFraction: null } }))
  await fails(f.post('predict', await f.draft(input.draft)), 'budget_paused')
  snapshot = await ok(f.write(snapshot, 'local', { budget: null }))
  const old = await run(3)
  f.append('compaction/end', {})
  await fails(f.post('predict', old), 'stale')
  const warm = await run(4)
  f.listeners.get('session/disposed')(f.session)
  await fails(f.post('predict', warm), 'stale')
  const active = await run(5)
  await f.dispose()
  f.mount()
  await fails(f.post('predict', active), 'stale')
  await run(6)
})

test('a late stop after revocation, cancellation or workspace drift cannot populate the LRU', async t => {
  const f = await fixture(t)
  let snapshot = await f.enableDraft()
  for (const action of ['cancel', 'workspace', 'revoke']) {
    const gate = Promise.withResolvers()
    const input = await f.draft('检查 ' + action)
    const before = f.state.calls.length
    f.state.stream = async function *() { yield suggestion; await gate.promise; yield stop }
    const response = await f.post('predict', input)
    const reader = response.body.getReader()
    assert.equal(JSON.parse(new TextDecoder().decode((await reader.read()).value)).type, 'candidate')
    if (action === 'cancel') await reader.cancel()
    if (action === 'workspace') f.state.workspace = { id: 'other' }
    if (action === 'revoke') snapshot = await ok(f.write(snapshot, 'privacy', { authorizedProviders: [] }))
    gate.resolve()
    if (action !== 'cancel') {
      const terminal = JSON.parse(new TextDecoder().decode((await reader.read()).value))
      assert.deepEqual([terminal.type, terminal.code], ['error', 'stale'])
    }
    assert.ok(f.state.calls.at(-1).signal.aborted)
    f.state.workspace = undefined
    if (action === 'revoke') snapshot = await ok(f.write(snapshot, 'privacy', { authorizedProviders: [provider] }))
    f.state.stream = async function *() { yield suggestion; yield stop }
    await frames(f.post('predict', await f.draft(input.draft)))
    assert.equal(f.state.calls.length, before + 2)
  }
})
