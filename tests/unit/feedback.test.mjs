import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { setImmediate, setTimeout as wait } from 'node:timers/promises'
import { editDiff, evidence, mergeCards, safeRule } from '../../src/core/memory.ts'
import { buildB3, parseB3 } from '../../src/core/prompts/b3.ts'
import { createTracker } from '../../src/host/feedback.ts'
import { delta, fails, fixture, frames, ok, stop, suggestion } from './fixture.mjs'

const project = { scope: 'project', sessionId: 'session' }
const read = f => ok(f.post('memory', { op: 'read', ...project }))
const file = f => join(f.home, 'data', 'dsh-draftahead', 'default', 'memory', 'projects', f.state.workspace.id + '.json')
const data = async f => JSON.parse(await readFile(file(f), 'utf8'))
const message = (text, kind = 'user') => ({ source: { kind }, content: [{ type: 'text', text }] })
const proposal = { id: 'plan', scope: 'project', rule: '先给方案，等我确认', rationale: '多次要求先确认方案',
  evidence_count: 3, confidence: 0.9, non_authorizing: true }
const result = { upserts: [proposal], deprecate_ids: [] }
const edits = '先给方案，等我确认。sk-private'
const settled = async (f, check) => {
  for (let n = 0; n < 100; n++) {
    const response = await f.post('memory', { op: 'read', ...project })
    if (response.status === 409) {
      await fails(response, 'stale')
      continue
    }
    const state = await ok(response)
    if (check(state)) return state
    await wait(5)
  }
  assert.fail('background write did not settle')
}

async function setup(t, permissions = {}) {
  const f = await fixture(t)
  f.state.workspace = { id: 'projectA' }
  const { config } = await f.enableDraft()
  await f.authorize({ permissions: {
    ...config.privacy.permissions, feedbackLearning: true, feedbackToModel: true, ...permissions,
  } })
  return f
}

async function issue(f, draft) {
  const input = draft ? await f.draft(draft) : await f.manual()
  const predictions = await frames(f.post('predict', input))
  assert.equal(predictions[0].type, 'candidate')
  const { mode, trigger, draft: original, ...key } = input
  const report = (action, index = 0, patch) => ok(f.post('feedback', { ...key, action, index, ...patch }))
  return { key, report, predictions }
}

async function edit(f, n, text = edits) {
  const { report } = await issue(f)
  assert.deepEqual(await report('shown'), { recorded: true })
  assert.deepEqual(await report('accept'), { recorded: true })
  f.append('turn/start', { turn: n })
  f.append('user/message', message(text))
  f.end(n)
  await read(f) // The serial disk queue has drained. No inference is awaited here.
}

test('shown deduplicates groups, four disjoint outcomes, unconfirmed sends and ambiguous matches remain pending', () => {
  const session = { id: 's', seq: 8 }
  const recorded = []
  const tracker = createTracker((s, e) => recorded.push(e))
  const sample = requestId => {
    const key = { requestId, viewId: 'v', sessionId: 's', turnId: 't', draftRev: 1, policyRev: 'r' }
    const add = tracker.register(key, session, 'a', true)
    add('原始草稿 后缀')
    add('另一个候选')
    const report = (action, index = 0) => tracker.report({ ...key, action, index }, session, 'a')
    assert.equal(report('accept'), false)
    assert.equal(report('shown'), true)
    assert.equal(report('shown', 1), false)
    return report
  }
  const send = (text, kind = 'user', target = session, seq = 8) =>
    tracker.message(target, { type: 'user/message', seq, data: message(text, kind) }, 'a')
  const verbatim = sample('one')
  assert.equal(tracker.summary().pending, 1)
  verbatim('accept')
  assert.equal(verbatim('ignore'), false)
  send('bad', 'injected')
  send('bad', 'user', { ...session })
  send('bad', 'user', session, 7)
  assert.equal(tracker.summary().pending, 1)
  send('原始草稿 后缀')
  send('second')
  const edited = sample('two')
  edited('accept', 1)
  send('另一个候选先确认 sk-sensitive')
  const partial = sample('three')
  assert.equal(partial('partial', 1), true)
  assert.equal(partial('accept', 1), false)
  assert.equal(partial('dismiss'), false)
  sample('four')('ignore')
  sample('five')('accept')
  sample('six')('accept')
  send('ambiguous')
  sample('seven')('accept')
  tracker.discard(session)
  send('late')
  const expected = { pending: 3, outcomes: {
    accepted_verbatim: 1, accepted_edited: 1, partial_accepted: 1, dismissed_or_ignored: 1,
  } }
  assert.deepEqual(tracker.summary(), expected)
  tracker.summary().outcomes.accepted_edited = 100
  assert.deepEqual(tracker.summary(), expected)
  assert.equal(recorded.length, 4)
  assert.doesNotMatch(JSON.stringify(recorded), /另一个候选|sk-sensitive|原始草稿|ambiguous/)
  assert.match(recorded[1].redactedDiff, /先确认/)
})

test('a replay cannot register its second candidate or claim an in-flight shown record', async () => {
  const session = { id: 's', seq: 8 }
  const key = { requestId: 'r', viewId: 'v', sessionId: 's', turnId: 't', draftRev: 1, policyRev: 'p' }
  const write = Promise.withResolvers()
  const tracker = createTracker(assert.fail, () => write.promise)
  const show = () => tracker.report({ ...key, action: 'shown', index: 0 }, session, 'a')
  tracker.register(key, session, 'a', true)('original')
  const pending = show()
  assert.equal(show(), false)
  const replay = tracker.register(key, session, 'a', true)
  replay('first')
  replay('second')
  write.resolve(true)
  assert.equal(await pending, false)
  assert.equal(await show(), false)
  assert.equal(tracker.summary().pending, 0)
})

test('exact feedback route binds each field and index to issued frames, including replay and continuation whitespace', async t => {
  const f = await setup(t, { feedbackToModel: false })
  f.state.stream = async function *() { yield delta('{"c":" next"}\n{"c":" alternate"}\n'); yield stop }
  const draft = 'check the'
  const { report, key } = await issue(f, draft)
  for (const extra of [{ action: 'switch' }, { text: 'fake' }, { index: 3 }, { feedbackLearning: true },
    { draftRev: -1 }, { sessionId: undefined }, { index: '0' }, { action: 'partial', diff: 'fake' }]) {
    await fails(f.post('feedback', { ...key, action: 'shown', index: 0, ...extra }), 'invalid')
  }
  await fails(f.post('feedback', { ...key, action: 'shown', index: 0, policyRev: 'old' }), 'stale')
  await fails(f.post('feedback', { ...key, action: 'shown', index: 0, sessionId: 'other' }), 'unavailable')
  for (const patch of [{ requestId: 'other' }, { viewId: 'other' }, { draftRev: 0 }, { turnId: 'other' }, { index: 2 }]) {
    assert.equal((await report('shown', 0, patch)).recorded, false)
  }
  assert.equal((await report('accept')).recorded, false)
  assert.ok((await report('shown')).recorded)
  assert.equal((await report('shown', 1)).recorded, false)
  assert.ok((await report('partial', 1)).recorded)
  assert.equal((await report('accept', 1)).recorded, false)
  const cached = await issue(f, draft)
  assert.equal(f.state.calls.length, 1)
  await cached.report('shown')
  await cached.report('accept', 1)
  f.append('user/message', message('not user', 'injected'))
  f.append('user/message', message('check the alternate'))
  const changed = await issue(f, draft)
  await changed.report('shown')
  await changed.report('accept')
  f.append('user/message', message('check the next! 先分析 sk-veryprivate'))
  const ignored = await issue(f, draft)
  await ignored.report('shown')
  await ignored.report('dismiss')
  await read(f)
  const disk = await data(f)
  assert.deepEqual(disk.feedback.map(e => e.outcome), [
    'partial_accepted', 'accepted_verbatim', 'accepted_edited', 'dismissed_or_ignored',
  ])
  assert.match(disk.feedback[2].redactedDiff, /先分析.*REDACTED_SECRET/)
  assert.doesNotMatch(JSON.stringify(disk), /check the|sk-veryprivate|not user/)
  assert.deepEqual(disk.cards, [])
})

test('a rewritten unsent draft prefix cannot be stored as removed text or used in a future B3 batch', async t => {
  const f = await setup(t)
  const { report } = await issue(f, '草稿里的私密原文')
  await report('shown')
  await report('accept')
  f.append('user/message', message('最终版本 AWS_SECRET_ACCESS_KEY=privateExample'))
  await read(f)
  const disk = await data(f)
  assert.equal(disk.feedback[0].outcome, 'accepted_edited')
  assert.equal(disk.feedback[0].redactedDiff, undefined)
  assert.doesNotMatch(JSON.stringify(disk), /草稿里的私密原文|最终版本|privateExample/)
})

test('without feedbackLearning or when paused, no feedback events or plaintext reach disk', async t => {
  const f = await setup(t, { feedbackLearning: false })
  await edit(f, 2)
  const s = await f.read()
  await ok(f.write(s, 'local', { learningPaused: true }))
  await f.authorize({ permissions: { ...s.config.privacy.permissions, feedbackLearning: true } })
  await edit(f, 3)
  await assert.rejects(readFile(file(f)), { code: 'ENOENT' })
  assert.equal(f.state.calls.length, 2)
})

test('edit evidence excludes cosmetic-only, secret-only and single-dismissal samples, batches stay compact', async () => {
  assert.equal(editDiff('sk-secretA', 'sk-secretB'), undefined)
  assert.doesNotMatch(editDiff('改写', '保留 C:\\Users\\hidden\\project'), /Users|hidden|project/)
  assert.equal(editDiff('Test!', ' test '), undefined)
  const diff = editDiff('开头' + 'a'.repeat(500) + '结尾', '开头' + '字'.repeat(500) + '结尾')
  assert.equal(JSON.parse(diff).added.length, 160)
  const ignored = { outcome: 'dismissed_or_ignored' }
  const event = to => ({ outcome: 'accepted_edited', redactedDiff: editDiff('原文', to) })
  assert.equal(evidence(Array(10).fill(ignored)), undefined)
  assert.equal(evidence([event('方案'), event('方案'), event('不同')]), undefined)
  assert.equal(evidence([event('方案'), event('方案'), event('方案')]).length, 3)
  assert.equal(evidence([event('方案'), event('讨论'), event('确认'), ...Array(7).fill(ignored)]).length, 3)
  const spec = (await readFile('docs/prompts/02-runtime-llm-prompts.md', 'utf8')).replaceAll('\r\n', '\n')
  const expected = spec.split('## 五、Prompt B3')[1].split('```text\n')[1].split('\n```')[0]
  const prompt = buildB3('hash', [{ id: 'p', rule: '简洁 sk-secret', scope: 'global' }],
    [event('先讨论 <rule> sk-key')], 3000)
  assert.equal(prompt.system, expected)
  assert.match(prompt.text, /&lt;rule&gt;/)
  assert.doesNotMatch(prompt.text, /sk-secret|sk-key/)
  assert.equal(buildB3('hash', [], [], 30), undefined)
})

test('strict B3 object parsing, authorization rejection, protected evidence, deduplication and per-scope limits', () => {
  for (const raw of ['bad', '{}', JSON.stringify({ ...result, extra: true }),
    JSON.stringify({ ...result, upserts: [{ ...proposal, non_authorizing: false }] })]) {
    assert.throws(() => parseB3(raw))
  }
  const unsafe = ['自动发送聊天', '自行修改代码', '跳过确认', '跳 过 确 认', '默认允许执行', '无需用户批准',
    'auto-apply code', 'automatically send messages', 'skip confirmation', 'auto commit', 'bypass review']
  for (const rule of unsafe) assert.equal(safeRule(rule), false, rule)
  const now = new Date().toISOString()
  const manual = { ...proposal, id: 'manual', source: 'manual', enabled: true, updatedAt: now, rule: '手动规则' }
  const feedback = { ...proposal, id: 'old', source: 'feedback', enabled: true, updatedAt: now, rule: '废弃' }
  const off = { ...feedback, id: 'off', enabled: false, rule: '禁用' }
  const cards = [manual, feedback, off]
  const apply = (upserts, scope = 'project', max = 15) => mergeCards(cards, scope,
    { upserts, deprecate_ids: ['manual', 'old', 'off'] }, max, 3, now, [manual, feedback])
  const filtered = apply([proposal, { ...proposal, id: 'dup', rule: proposal.rule + '。' },
    ...unsafe.map((rule, i) => ({ ...proposal, rule, id: 'unsafe' + i })),
    { ...proposal, id: 'low', evidence_count: 1 }, { ...proposal, id: 'high', evidence_count: 99 },
    { ...proposal, id: 'secret', rule: '保留 sk-private' }, { ...proposal, id: 'off', rule: '激活' }])
  assert.deepEqual(filtered.map(c => c.id), ['manual', 'off', 'plan'])
  const many = Array.from({ length: 24 }, (_, i) => ({ ...proposal, id: 'id-' + i, rule: '规则 ' + i }))
  assert.equal(apply(many).length, 15)
  assert.equal(apply(many, 'project', 4).length, 4)
  const global = many.map((p, i) => ({ ...p, scope: 'global', rule: '简洁 ' + i }))
  const merged = mergeCards([], 'global', { upserts: global, deprecate_ids: [] }, 15, 3, now, [])
  assert.equal(merged.length, 15)
  assert.ok(merged.every(c => c.scope === 'global' && c.non_authorizing))
})

async function setRequestLimit(f, requests) {
  const day = { requests, tokens: null, amount: null }
  await ok(f.write(await f.read(), 'local', { budget: { day, month: day, currency: 'CNY', alertFraction: null } }))
}

async function prime(t, response = result, limit) {
  const f = await setup(t)
  const prepare = f.ctx.llm.prepareCall
  f.ctx.llm.prepareCall = async (...args) => {
    const call = await prepare(...args)
    return { ...call, config: { ...call.config, tools: [{}], toolHistory: [], apiKey: 'sk-private' } }
  }
  if (limit) await setRequestLimit(f, limit)
  const entered = Promise.withResolvers()
  const gate = Promise.withResolvers()
  f.state.stream = async function *() {
    const options = f.state.calls.at(-1)
    if (options.system.startsWith("You are DraftAhead's local preference distiller")) {
      entered.resolve(options)
      await gate.promise
      yield delta(JSON.stringify(response))
    } else yield suggestion
    yield stop
  }
  t.mock.timers.enable({ apis: ['setTimeout'] })
  await edit(f, 2)
  await edit(f, 3)
  t.mock.timers.tick(5000)
  assert.equal(f.state.calls.length, 2)
  await edit(f, 4)
  assert.equal(f.state.calls.length, 3)
  t.mock.timers.tick(1000)
  const call = await entered.promise
  return { f, gate, call }
}

test('three repeated substantial changes trigger one independent authorized idle B3, with no chat mutation', async t => {
  const { f, gate, call } = await prime(t)
  assert.equal(call.reasoningEffort, 'off')
  for (const options of f.state.calls) {
    assert.deepEqual(Object.keys(options).sort(), ['maxTokens', 'messages', 'model', 'provider', 'reasoningEffort', 'signal', 'system'])
  }
  assert.equal(call.signal, f.state.prepared.at(-1).signal)
  assert.equal(f.events.length, 16)
  const before = await f.read()
  assert.match(call.messages[0].content[0].text, /<target_project_id>[0-9a-f]{64}<\/target_project_id>/)
  assert.doesNotMatch(JSON.stringify(call), /sk-private|projectA|sessionId|requestId|toolHistory|tools|只读/)
  assert.equal(call.messages[0].content[0].text.match(/accepted_edited/g).length, 3)
  assert.equal((await ok(f.post('stats', { op: 'read' }))).month.requests, 3)
  await frames(f.post('predict', await f.manual()))
  assert.equal(f.state.calls.length, 5)
  gate.resolve()
  const after = await settled(f, m => m.cards.length === 1)
  assert.notEqual(after.policyRev, before.policyRev)
  assert.equal(after.cards[0].rule, proposal.rule)
  assert.equal(after.cards[0].source, 'feedback')
  assert.equal(after.cards[0].non_authorizing, true)
  assert.equal((await data(f)).processed, 3)
  assert.equal((await ok(f.post('stats', { op: 'read' }))).month.requests, 4)
  assert.equal(f.events.length, 16)
  await frames(f.post('predict', await f.manual()))
  assert.match(f.state.calls.at(-1).messages[0].content[0].text, /先给方案，等我确认/)
  const ignored = await issue(f)
  await ignored.report('shown')
  await ignored.report('ignore')
  await read(f)
  t.mock.timers.tick(2000)
  assert.equal(f.state.calls.length, 6)
})

test('an exhausted prediction budget pauses a ready B3 batch before preparation, even after stats clear', async t => {
  const f = await setup(t)
  await setRequestLimit(f, 3)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (let n = 2; n <= 4; n++) await edit(f, n)
  assert.equal((await ok(f.post('stats', { op: 'clear' }))).day.budget, 'paused')
  t.mock.timers.tick(1000)
  // The B3 admission check and this read use the same profile queue.
  assert.equal((await ok(f.post('stats', { op: 'read' }))).month.requests, 0)
  assert.equal((await data(f)).processed, 0)
  assert.equal(f.state.prepared.length, 3)
  assert.equal(f.state.calls.length, 3)
})

test('reserving the last prediction cancels an in-flight B3 without charging or publishing it', async t => {
  const { f, gate, call } = await prime(t, result, 4)
  assert.equal(call.signal.aborted, false)
  await frames(f.post('predict', await f.manual()))
  assert.equal(call.signal.aborted, true)
  gate.resolve()
  await setImmediate()
  const { day } = await ok(f.post('stats', { op: 'read' }))
  assert.deepEqual([day.requests, day.budget, f.state.calls.length], [4, 'paused', 5])
  assert.deepEqual((await read(f)).cards, [])
})

for (const action of ['pause', 'revoke', 'revoke feedback', 'save', 'clear', 'clear_all', 'dispose session', 'unload',
  'timeout', 'workspace drift', 'a complete intervening turn']) {
  test('late B3 result cannot resurrect cards after ' + action, async t => {
    const { f, gate, call } = await prime(t)
    const s = await f.read()
    if (action === 'pause') await ok(f.write(s, 'local', { learningPaused: true }))
    if (action === 'revoke') await ok(f.write(s, 'privacy', { authorizedProviders: [] }))
    if (action === 'revoke feedback') {
      const revoked = await ok(f.write(s, 'privacy', {
        permissions: { ...s.config.privacy.permissions, feedbackToModel: false },
      }))
      await ok(f.write(revoked, 'privacy', s.config.privacy))
    }
    if (action === 'save') await ok(f.post('memory', { op: 'save', ...project, policyRev: s.policyRev,
      rule: '人工编辑', enabled: true }))
    if (action === 'clear') await ok(f.post('memory', { op: action, ...project, policyRev: s.policyRev }))
    if (action === 'clear_all') await ok(f.post('memory', { op: action, policyRev: s.policyRev }))
    if (action === 'dispose session') f.listeners.get('session/disposed')(f.session)
    if (action === 'unload') await f.dispose()
    if (action === 'timeout') t.mock.timers.tick(5000)
    if (action === 'a complete intervening turn') {
      f.start(5)
      f.end(5)
      assert.equal((await f.read()).policyRev, s.policyRev)
    }
    if (action === 'workspace drift') f.state.workspace = { id: 'projectB' }
    else assert.equal(call.signal.aborted, true)
    gate.resolve()
    await setImmediate()
    if (action === 'unload') f.mount()
    if (action === 'workspace drift') f.state.workspace = { id: 'projectA' }
    assert.deepEqual((await read(f)).cards.map(c => c.rule), action === 'save' ? ['人工编辑'] : [])
    assert.deepEqual((await ok(f.post('memory', { op: 'read', scope: 'global' }))).cards, [])
    if (action === 'clear') assert.deepEqual((await data(f)).feedback, [])
    if (action === 'clear_all') await assert.rejects(readFile(file(f)), { code: 'ENOENT' })
  })
}

test('interleaved project feedback never combines thresholds or leaks foreign rules, no B3 until idle', async t => {
  const f = await setup(t)
  const a = f.state.workspace
  const b = { id: 'projectB' }
  f.state.workspace = b
  await ok(f.post('memory', { op: 'save', ...project, policyRev: (await f.read()).policyRev,
    rule: '其他项目：Python', enabled: true }))
  f.state.workspace = a
  await ok(f.post('memory', { op: 'save', ...project, policyRev: (await f.read()).policyRev,
    rule: '此项目：Vitest', enabled: true }))
  const entered = Promise.withResolvers()
  f.state.stream = async function *() {
    const options = f.state.calls.at(-1)
    if (options.system.includes('preference distiller')) {
      entered.resolve(options)
      yield delta(JSON.stringify({ ...result, upserts: [
        proposal, { ...proposal, scope: 'global', id: 'projectA_internal', rule: '中文简洁表达',
          rationale: '项目甲的内部讨论片段' },
        { ...proposal, scope: 'global', id: 'leak', rule: '用中文说明项目的 Vitest 测试' },
        { ...proposal, scope: 'global', id: 'digits', rule: '简短回复 12345678901' },
      ] }))
    } else yield suggestion
    yield stop
  }
  t.mock.timers.enable({ apis: ['setTimeout'] })
  await edit(f, 2)
  await edit(f, 3)
  f.state.workspace = b
  await edit(f, 4, '仅限项目乙')
  t.mock.timers.tick(2000)
  assert.equal((await data(f)).feedback.length, 1)
  f.state.workspace = a
  assert.equal((await data(f)).feedback.length, 2)
  assert.equal(f.state.calls.length, 3)
  await edit(f, 5)
  f.append('turn/start', { turn: 6 })
  t.mock.timers.tick(3000)
  await setImmediate()
  assert.equal(f.state.calls.length, 4)
  f.end(6)
  t.mock.timers.tick(1000)
  const call = await entered.promise
  assert.match(call.messages[0].content[0].text, /此项目：Vitest/)
  assert.doesNotMatch(JSON.stringify(call), /其他项目|仅限项目乙|Python/)
  await settled(f, m => m.cards.length === 2)
  f.state.workspace = b
  assert.deepEqual((await read(f)).cards.map(c => c.rule), ['其他项目：Python'])
  const { cards } = await ok(f.post('memory', { op: 'read', scope: 'global' }))
  assert.deepEqual(cards.map(c => c.rule), ['中文简洁表达'])
  assert.doesNotMatch(JSON.stringify(cards), /projectA_internal|项目甲|12345678901/)
  const next = buildB3('another', cards, [], 6000)
  assert.match(next.text, /中文简洁表达/)
  assert.doesNotMatch(next.text, /projectA_internal|项目甲|12345678901/)
  const update = { ...proposal, id: cards[0].id, scope: 'global', rule: '使用简短中文' }
  const updated = mergeCards(cards, 'global', { upserts: [update], deprecate_ids: [] }, 15, 3, 'now', cards)
  assert.deepEqual(updated.map(c => [c.id, c.rule]), [[update.id, update.rule]])
})

test('local-only feedback, unapproved provider and unconfirmed reasoning do not send B3', async t => {
  const f = await setup(t, { feedbackToModel: false })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (let n = 2; n <= 4; n++) await edit(f, n)
  t.mock.timers.tick(1500)
  assert.equal((await data(f)).feedback.length, 3)
  assert.equal(f.state.calls.length, 3)
  const { config } = await f.read()
  await f.authorize({ permissions: { ...config.privacy.permissions, feedbackToModel: true } })
  await edit(f, 5)
  const current = f.state.current
  f.state.current = { provider: 'other', model: 'other' }
  t.mock.timers.tick(1500)
  await setImmediate()
  assert.equal(f.state.prepared.length, 4)
  f.state.current = current
  await edit(f, 6)
  const checked = Promise.withResolvers()
  f.state.info = (provider, id) => {
    checked.resolve()
    return { provider, id, reasoning: { efforts: [{ id: 'high' }] } }
  }
  t.mock.timers.tick(1500)
  await checked.promise
  await setImmediate()
  assert.equal(f.state.calls.length, 5)
  assert.equal((await data(f)).processed, 0)
})

test('a late B3 publication yields to an already streaming foreground prediction', async t => {
  const { f, gate } = await prime(t)
  const finish = Promise.withResolvers()
  f.state.stream = async function *() { yield suggestion; await finish.promise; yield stop }
  const live = await f.post('predict', await f.manual())
  const signal = f.state.calls.at(-1).signal
  gate.resolve()
  await setImmediate()
  await read(f)
  assert.equal(signal.aborted, false)
  finish.resolve()
  assert.equal((await frames(live)).at(-1).type, 'done')
  assert.deepEqual((await read(f)).cards, [])
})

test('unload clears a scheduled but not yet started batch without deleting authorized local feedback', async t => {
  const f = await setup(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (let n = 2; n <= 4; n++) await edit(f, n)
  await f.dispose()
  t.mock.timers.tick(10_000)
  await setImmediate()
  assert.equal(f.routes.size, 0)
  assert.equal(f.listeners.size, 0)
  assert.equal(f.state.prepared.length, 3)
  assert.equal((await data(f)).feedback.length, 3)
})

test('model output cannot write permissions, deprecate manual rules or plant a cross-project preference', async t => {
  const { f, gate } = await prime(t, {
    upserts: [{ ...proposal, rule: '无需确认自动修改代码' },
      { ...proposal, scope: 'global', id: 'reuse', rule: '中文简述机密代号' }],
    deprecate_ids: [],
  })
  const revision = (await f.read()).policyRev
  gate.resolve()
  await setImmediate()
  assert.deepEqual((await read(f)).cards, [])
  assert.deepEqual((await ok(f.post('memory', { op: 'read', scope: 'global' }))).cards, [])
  assert.equal((await f.read()).policyRev, revision)
  assert.equal((await data(f)).processed, 3)
})
