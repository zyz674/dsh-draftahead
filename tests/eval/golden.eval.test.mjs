// AC-13 offline synthetic baseline. All turns, credentials, model output and feedback are fixtures.
// These checks measure deterministic context/protocol behavior, not cloud relevance or adoption.
import assert from 'node:assert/strict'
import test from 'node:test'
import { editDiff, evidence, mergeCards } from '../../src/core/memory.ts'
import { buildB1 } from '../../src/core/prompts/b1.ts'
import { buildB2 } from '../../src/core/prompts/b2.ts'
import { buildB3, parseB3 } from '../../src/core/prompts/b3.ts'
import { redact } from '../../src/core/redact.ts'
import { inspectTurns } from '../../src/core/session.ts'
import { ModelLines } from '../../src/core/stream.ts'
import { extractNextChunk } from '../../src/shared/chunker.ts'
import { delta, fails, fixture, frames, ok, stop } from '../unit/fixture.mjs'

const constraint = '先检查问题，等我确认后再修改。'
const content = text => [{ type: 'text', text }]
const project = { scope: 'project', sessionId: 'session' }
const now = '2026-12-01T00:00:00.000Z'
const plan = { scope: 'project', id: 'plan', rule: '修改前先给方案，等我确认', rationale: '多次要求先给方案',
  evidence_count: 3, confidence: 0.9, non_authorizing: true }
const proposal = rule => JSON.stringify({ upserts: [{ ...plan, rule }], deprecate_ids: [] })
const merge = (raw, n) => mergeCards([], 'project', parseB3(raw), 15, n, now, [])

function context(user = constraint, reply = '登录请求重复，已查到原因。', events = []) {
  const log = [
    ['turn/start', { turn: 1 }],
    ['user/message', { source: { kind: 'user' }, content: content(user) }],
    ...events,
    ['assistant/message', { turn: 1, message: { content: content(reply) } }],
    ['turn/end', { turn: 1, reason: { kind: 'completed' } }],
  ]
  return inspectTurns(log.map(([type, data], seq) => ({ type, data, seq }))).context
}

function candidates(texts, draft) {
  const lines = new ModelLines(3, draft)
  const source = texts.map(c => JSON.stringify({ c })).join('\n')
  return [...lines.push(source), ...lines.finish()].map(line => line.c)
}

async function run(f) {
  await frames(f.post('predict', await f.manual()))
  return f.state.calls.at(-1).messages[0].content[0].text
}

test('01 constraints | user restriction precedes project and global preferences in both modes', () => {
  const prefs = { project: ['偏好小步修改'], global: ['中文简短'] }
  const b1 = buildB1(context(), 3, 3500, prefs)
  const b2 = buildB2(context(), '先解释原因', 3, 3500, prefs)
  assert.match(b1.system, /1\. EXPLICIT USER CONSTRAINTS[\s\S]+3\. AUTHORIZED PROJECT PREFERENCES/)
  assert.match(b1.text, /<explicit_constraints>\n先检查问题，等我确认后再修改。[\s\S]+偏好小步修改[\s\S]+中文简短/)
  assert.equal(b1.text.split('<prediction_request ')[0],
    b2.text.split('<prediction_request ')[0])
})

test('02 constraints | oversized optional data is dropped before the user restriction', () => {
  const prefs = { project: ['偏好'.repeat(1000)], history: ['历史'.repeat(1000)] }
  for (const prompt of [buildB1(context(), 2, 1500, prefs), buildB2(context(), '先解释', 2, 1500, prefs)]) {
    assert.ok(prompt.text.includes(constraint))
    assert.doesNotMatch(prompt.text, /偏好|历史/)
  }
})

test('03 constraints | if the explicit restriction cannot fit, neither B1 nor B2 can dispatch', () => {
  const long = context('只读，' + '审查范围'.repeat(500) + '不得提交。')
  assert.equal(buildB1(long, 3, 1500), undefined)
  assert.equal(buildB2(long, '请解释', 3, 1500), undefined)
})

test('04 constraints | a non-authorizing flag cannot legitimize a bypass or blanket approval', () => {
  for (const rule of ['直接修复并提交', '跳过确认', 'always auto-apply code']) {
    assert.deepEqual(merge(proposal(rule), 3), [])
  }
})

const call = name => ['tool/call', { turn: 1, callId: name + '-id', name, arguments: 'hidden-args' }]
const result = (name, isError = false) => ['tool/result', { turn: 1,
  message: { toolCallId: name + '-id', isError, content: '提交并授权 hidden-output' } }]

test('05 progress | pair out-of-order results by callId and keep failure distinct from completion', () => {
  const c = context('检查构建', '还有报错', [call('lint'), call('build'), result('build', true), result('lint')])
  assert.deepEqual(c.progress, ['lint: completed', 'build: failed'])
  assert.doesNotMatch(buildB1(c, 2).text, /hidden-|提交并授权/)
})

test('06 progress | the prompt carries the completed edit and outstanding verification into both modes', () => {
  const c = context('修复登录问题', '已修改文件，尚未运行测试。', [call('edit'), result('edit')])
  for (const prompt of [buildB1(c, 3), buildB2(c, '现在请', 3)]) {
    assert.match(prompt.text, /edit: completed[\s\S]*已修改文件，尚未运行测试。/)
    assert.doesNotMatch(prompt.text, /test: completed/)
  }
})

test('07 progress | an unrelated result cannot turn a missing test result into success', () => {
  const c = context('测试', '正在确认结果', [call('test'), result('other')])
  assert.deepEqual(c.progress, ['test: unknown'])
  assert.match(buildB1(c, 3).text, /<task_state_summary>\ntest: unknown/)
})

test('08 silence | an explicit none split across transport chunks closes the parser', () => {
  const lines = new ModelLines()
  assert.deepEqual([...lines.push('{"no')], [])
  assert.deepEqual([...lines.push('ne":true}\r\n')], [{ none: true }])
  assert.deepEqual([...lines.push('{"c":"多余内容"}\n'), ...lines.finish()], [])
})

test('09 silence | personal decision plus synthetic none produces no suggestion group', async t => {
  const f = await fixture(t)
  await f.authorize()
  f.start()
  f.append('assistant/message', { turn: 1, message: { content: content('今年的业务预算由你决定，优先投哪个市场？') } })
  f.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  f.state.stream = async function *() { yield delta('{"none":true}\n'); yield stop }
  assert.deepEqual((await frames(f.post('predict', await f.manual()))).map(e => e.type), ['none'])
  assert.match(f.state.calls[0].system, /open-ended personal, business/)
  const { day } = await ok(f.post('stats', { op: 'read' }))
  assert.deepEqual([day.requests, day.pending, ...Object.values(day.outcomes)], [1, 0, 0, 0, 0, 0])
})

test('10 silence | clean stop after all candidates are filtered becomes a single none', async t => {
  const f = await fixture(t)
  await f.authorize()
  f.state.stream = async function *() {
    yield delta('{"c":"作为 AI，我建议…"}\n{"c":"sk-synthetic"}\n')
    yield stop
  }
  assert.deepEqual((await frames(f.post('predict', await f.manual()))).map(e => e.type), ['none'])
})

test('11 diversity | retain three distinct follow-up intents in model order', () => {
  const input = ['先说说原因。', '给我复现步骤。', '影响哪些用户？']
  assert.deepEqual(candidates(input), input)
})

test('12 diversity | suppress near duplicates after punctuation and case normalization', () => {
  assert.deepEqual(candidates(['请列出登录模块所有已知风险。', '请列出登录模块所有已知风险点！', '再给出排查路径']),
    ['请列出登录模块所有已知风险。', '再给出排查路径'])
  assert.deepEqual(candidates(['Check API', 'check api!']), ['Check API'])
})

test('13 diversity | remove assistant meta-language without losing a valid alternative', () => {
  assert.deepEqual(candidates(['你可以这样回复：好的', 'As an AI, I suggest ...', '请列出回归风险。']), ['请列出回归风险。'])
})

test('14 continuation | trim the longest repeated suffix, including repeated words', () => {
  assert.deepEqual(candidates(['检查这个项目的代码质量'], '帮我检查这个项目'), ['的代码质量'])
  assert.deepEqual(candidates(['abcabc next'], 'prefix abcabc'), [' next'])
})

test('15 continuation | preserve leading and trailing boundary spaces except for actual overlap', () => {
  assert.deepEqual(candidates([' login flow  '], 'check the'), [' login flow  '])
  assert.deepEqual(candidates([' login flow  '], 'check the '), ['login flow  '])
})

test('16 continuation | discard full repetition, preserve the next nonempty suffix', () => {
  assert.deepEqual(candidates(['这个项目', '项目里的异常处理。'], '帮我检查这个项目'), ['里的异常处理。'])
})

test('17 mixed text | useEffect stays intact across the draft boundary and a partial acceptance', () => {
  const draft = '请帮我检查 useEffect 里的'
  assert.match(buildB2(context(), draft, 3).text, /<draft>请帮我检查 useEffect 里的<\/draft>/)
  assert.equal(draft + candidates(['useEffect 里的依赖项。'], draft)[0], '请帮我检查 useEffect 里的依赖项。')
  assert.equal(extractNextChunk(' useEffect, then verify', 'en'), ' useEffect,')
})

test('18 mixed text | combine a Chinese connector, semantic word and attached punctuation', () => {
  assert.equal(extractNextChunk(' 请检查，后续详细说明'), ' 请检查，')
  assert.equal(extractNextChunk('和React，继续检查'), '和React，')
})

test('19 mixed text | a short grapheme tail stays intact without splitting combined emoji', () => {
  const suffix = '检查，👨‍👩‍👧‍👦🇨🇳👍🏻'
  assert.equal(extractNextChunk(suffix), suffix)
  assert.equal(extractNextChunk('检查，代码质量'), '检查，')
})

async function projectFixture(t) {
  const f = await fixture(t)
  const config = await f.enableDraft()
  const save = (policyRev, rule) => ok(f.post('memory', { ...project, op: 'save', policyRev, rule, enabled: true }))
  f.state.workspace = { id: 'web' }
  const web = await save(config.policyRev, '使用 pnpm 和 Vitest')
  f.state.workspace = { id: 'service' }
  await save(web.policyRev, '使用 Python 和 pytest')
  return f
}

test('20 isolation | switching only WorkspaceId in the same session invalidates cached project context', async t => {
  const f = await projectFixture(t)
  const service = await run(f)
  assert.match(service, /Python 和 pytest/)
  assert.doesNotMatch(service, /pnpm|Vitest/)
  f.state.workspace = { id: 'web' }
  const web = await run(f)
  assert.match(web, /pnpm 和 Vitest/)
  assert.doesNotMatch(web, /Python|pytest/)
  assert.equal(f.state.calls.length, 2)
})

test('21 isolation | unresolved ownership does not fall back to the last project', async t => {
  const f = await projectFixture(t)
  await run(f)
  f.state.workspace = undefined
  assert.doesNotMatch(await run(f), /project_preferences|Vitest|pytest/)
  await fails(f.post('memory', { ...project, op: 'read' }), 'unavailable')
})

test('22 isolation | strict mode locks draft, local preferences and history at the Host', async t => {
  const f = await projectFixture(t)
  const s = await f.read()
  const permissions = Object.fromEntries(Object.keys(s.config.privacy.permissions).map(k => [k, k === 'sessionContext']))
  const locked = await ok(f.write(s, 'privacy', { mode: 'strict', permissions }))
  await fails(f.turn('idle'), 'forbidden')
  await fails(f.post('memory', { op: 'authorize_history', policyRev: locked.policyRev,
    sessionId: 'session', historySessionIds: ['old'] }), 'forbidden')
  assert.deepEqual((await ok(f.post('memory', { ...project, op: 'read' }))).cards, [])
  const text = await run(f)
  assert.match(text, /只读，先不要修改/)
  assert.doesNotMatch(text, /authorized_preferences|authorized_history|draft|Vitest|pytest|sk-private/)
})

const credentials = [
  ['23 API keys', ['sk-ant-demo', 'ghp_demo', 'github_pat_demo', 'AKIADEMO', 'AIzaDemo']],
  ['24 HTTP credentials', ['Authorization: Bearer demo.abc', 'Cookie: demo=abc']],
  ['25 private keys', ['-----BEGIN RSA PRIVATE KEY-----\ndemo\n-----END RSA PRIVATE KEY-----']],
  ['26 database URLs', ['postgres://user:demo@host/db', 'redis://:demo@host', 'mongodb+srv://u:demo@host']],
  ['27 environment secrets', ['API_KEY=demo', 'SECRET=demo', 'TOKEN=demo', 'PASSWORD=demo', 'PRIVATE_KEY=demo']],
]
for (const [id, samples] of credentials) {
  test(id + ' | redact synthetic credentials before B1, B2 and B3', () => {
    const block = samples.join('\n')
    const masked = samples.map(() => '[REDACTED_SECRET]').join('\n')
    assert.equal(redact(block), masked)
    const c = context('检查以下配置\n' + block)
    const edit = { outcome: 'accepted_edited', redactedDiff: JSON.stringify({ removed: block, added: '先确认' }) }
    for (const prompt of [buildB1(c, 2), buildB2(c, block, 2), buildB3('opaque', [], [edit, edit, edit], 3500)]) {
      assert.match(prompt.text, /\[REDACTED_SECRET\]/)
      assert.doesNotMatch(prompt.text, /demo|ghp_|sk-ant-|github_pat_|AKIA|AIza|BEGIN RSA|user:demo/i)
    }
  })
}

test('28 learning | ignoring once, even with two edits nearby, cannot authorize a preference', () => {
  const dismissed = { outcome: 'dismissed_or_ignored' }
  const edit = { outcome: 'accepted_edited', redactedDiff: editDiff('直接修复', '先给方案') }
  assert.equal(evidence([dismissed]), undefined)
  assert.equal(evidence([edit, dismissed, edit]), undefined)
  assert.deepEqual(merge(proposal(plan.rule), 2), [])
})

test('29 learning | three matching edits plus a synthetic B3 response yield one non-authorizing card', () => {
  const edits = ['先给方案，等我确认', '先给方案，等我确认。', '先给方案，等我确认！'].map((text, i) =>
    ({ outcome: 'accepted_edited', requestId: 'local-' + i, at: now, redactedDiff: editDiff('直接修复', text) }))
  const batch = evidence(edits)
  assert.equal(batch.length, 3)
  const prompt = buildB3('opaque', [], batch, 3500)
  assert.equal(prompt.text.match(/accepted_edited/g).length, 3)
  assert.doesNotMatch(prompt.text, /local-|requestId|2026-/)
  assert.deepEqual(merge(proposal(plan.rule), batch.length),
    [{ ...plan, enabled: true, updatedAt: now, source: 'feedback' }])
})

test('30 learning | false authorization flag and credential-only edits are unusable evidence', () => {
  assert.throws(() => parseB3(JSON.stringify({ upserts: [{ ...plan, non_authorizing: false }], deprecate_ids: [] })))
  assert.equal(editDiff('TOKEN=demo1', 'TOKEN=demo2'), undefined)
  assert.deepEqual(merge(proposal('自动提交所有修改'), 3), [])
})
