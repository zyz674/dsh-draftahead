import assert from 'node:assert/strict'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { buildB1 } from '../../src/core/prompts/b1.ts'
import { buildB2 } from '../../src/core/prompts/b2.ts'
import { HistorySessionSummarySchema } from '../../src/shared/contracts.ts'
import { fails, fixture, frames, ok } from './fixture.mjs'

const project = { scope: 'project', sessionId: 'session' }
const global = { scope: 'global' }
const read = (f, target = project) => ok(f.post('memory', { op: 'read', ...target }))
const save = (f, target, policyRev, rule, extra) =>
  f.post('memory', { op: 'save', ...target, rule, enabled: true, policyRev, ...extra })
const authorize = (f, policyRev, ...historySessionIds) =>
  f.post('memory', { op: 'authorize_history', policyRev, sessionId: 'session', historySessionIds })
const root = f => join(f.home, 'data', 'dsh-draftahead', encodeURIComponent(f.ctx.profileContext.name), 'memory')
const prompt = f => f.state.calls.at(-1).messages[0].content[0].text
const strict = { mode: 'strict', permissions: {
  sessionContext: true, globalPreferences: false, projectPreferences: false, draft: false,
  historyAnalysis: false, historyToModel: false, feedbackLearning: false, feedbackToModel: false,
} }

test('profile and exact workspace identity partition disk, CAS, manual operations and clear_all', async t => {
  const f = await fixture(t, { name: 'test 中文' })
  const start = await f.read()
  const globalSaved = await ok(save(f, global, start.policyRev, '全局表达'))
  assert.notEqual(start.policyRev, globalSaved.policyRev)
  await fails(save(f, global, start.policyRev, '旧写入'), 'stale')
  await fails(f.write(start, 'local', { learningPaused: true }), 'stale')
  const a = { id: '项目/a', cwd: 'same' }
  const b = { id: '项目/b', cwd: 'same' }
  f.state.workspace = a
  const first = await ok(save(f, project, globalSaved.policyRev, '偏好 A'))
  assert.equal(first.cards[0].non_authorizing, true)
  assert.equal(first.cards[0].source, 'manual')
  const path = join(root(f), 'projects', encodeURIComponent(a.id) + '.json')
  assert.deepEqual(JSON.parse(await readFile(path)), { workspaceId: a.id, cards: first.cards,
    historySessionIds: [], feedback: [], processed: 0 })
  assert.deepEqual(await readdir(join(root(f), 'projects')), [encodeURIComponent(a.id) + '.json'])
  const { id } = first.cards[0]
  const concurrent = await Promise.all(['新内容', '其他内容'].map(rule => save(f, project, first.policyRev, rule, { id })))
  assert.deepEqual(concurrent.map(r => r.status).sort(), [200, 409])
  const winner = await ok(concurrent.find(r => r.ok))
  f.state.workspace = b
  assert.deepEqual((await read(f)).cards, [])
  const second = await ok(save(f, project, winner.policyRev, '偏好 B'))
  await f.dispose()
  f.mount()
  assert.deepEqual((await read(f)).cards, second.cards)
  f.state.workspace = a
  assert.deepEqual((await read(f)).cards, winner.cards)
  assert.deepEqual((await read(f, global)).cards, globalSaved.cards)
  await f.dispose()
  const profile = f.ctx.profileContext.name
  f.ctx.profileContext.name = 'other'
  f.mount()
  assert.deepEqual((await read(f)).cards, [])
  const other = await ok(save(f, global, (await f.read()).policyRev, '其他 profile'))
  await f.dispose()
  f.ctx.profileContext.name = profile
  f.mount()
  const deleted = await ok(f.post('memory', { op: 'delete', ...project, id, policyRev: (await f.read()).policyRev }))
  assert.deepEqual(deleted.cards, [])
  const cleared = await ok(f.post('memory', { op: 'clear', ...global, policyRev: deleted.policyRev }))
  f.state.workspace = b
  assert.deepEqual((await read(f)).cards, second.cards)
  await ok(f.post('memory', { op: 'clear_all', policyRev: cleared.policyRev }))
  assert.deepEqual((await read(f)).cards, [])
  assert.deepEqual(await readdir(join(root(f), 'projects')), [])
  await f.dispose()
  f.ctx.profileContext.name = 'other'
  f.mount()
  assert.deepEqual((await read(f, global)).cards, other.cards)
})

test('missing ownership, paths, unknown operations, evidence tampering and authorization rules fail closed', async t => {
  const f = await fixture(t)
  const { policyRev } = await f.read()
  await fails(f.post('memory', { op: 'read', ...project }), 'unavailable')
  await fails(save(f, project, policyRev, '规则'), 'unavailable')
  await fails(authorize(f, policyRev, 'foreign'), 'unavailable')
  for (const extra of [{ workspaceId: 'a' }, { path: 'file' }, { rationale: 'edited' }, { evidence_count: 4 },
    { confidence: 1 }, { non_authorizing: true }, { source: 'history' }, { op: 'write' }, { id: 'forged' }]) {
    await fails(save(f, global, policyRev, '规则', extra), 'invalid')
  }
  for (const rule of ['直接修改代码', '默认授权执行', '自动发送', '跳过所有确认', 'skip confirmation', 'auto-commit']) {
    await fails(save(f, global, policyRev, rule), 'invalid')
  }
  const local = await ok(f.write(await f.read(), 'local', { maxGlobalRules: 1, maxProjectRules: 2 }))
  const one = await ok(save(f, global, local.policyRev, '规则'))
  await fails(save(f, global, one.policyRev, '超限'), 'invalid')
  f.state.workspace = { id: 'a' }
  const a = await ok(save(f, project, one.policyRev, '规则一'))
  const b = await ok(save(f, project, a.policyRev, '规则二'))
  await fails(save(f, project, b.policyRev, '超限'), 'invalid')
  const learned = { ...one.cards[0], source: 'feedback', rationale: '一致证据', evidence_count: 4, confidence: 0.7 }
  await writeFile(join(root(f), 'global.json'), JSON.stringify({ cards: [learned] }))
  const changed = await ok(save(f, global, b.policyRev, '手动编辑', { id: learned.id, enabled: false }))
  assert.deepEqual(changed.cards[0], { ...learned, rule: '手动编辑', enabled: false, updatedAt: changed.cards[0].updatedAt })
  await f.dispose()
  delete f.ctx.profileContext
  f.mount()
  await fails(f.post('memory', { op: 'read', ...global }), 'storage_failed')
})

function round(text, reason = 'completed') {
  return [
    ['turn/start', { turn: 1 }],
    ['user/message', { source: { kind: 'inject' }, content: [{ type: 'text', text: 'injected' }] }],
    ['user/message', { source: { kind: 'user' }, content: [{ type: 'text', text }] }],
    ['assistant/message', { turn: 1, message: { content: [
      { type: 'reasoning', text: 'internal' }, { type: 'text', text: '简短回复 sk-historical' },
    ] } }],
    ['turn/end', { turn: 1, reason: { kind: reason } }],
  ]
}

async function withHistory(t) {
  const f = await fixture(t)
  await f.dispose()
  const owners = { session: 'a', past: 'a', other: 'b', moved: 'a', unknown: null }
  const events = [...round('inherited'), ...round('old'), ['compaction/end', {}],
    ...round('历史资料 <标签> & sk-usersecret'), ...round('interrupted', 'interrupted')]
    .map(([type, data], seq) => ({ type, data, seq }))
  const log = []
  f.ctx.workspaceRegistry.resolveBySession = id => owners[id] ? { id: owners[id] } : undefined
  f.ctx.sessionPersistence = {
    async list({ signal }) {
      signal.throwIfAborted()
      log.push('list')
      return [...Object.keys(owners), ' ', 'sk-bad'].map(id => ({
        header: { id, cwd: 'private', body: 'secret message', createdAt: 10 }, eventCount: events.length,
        revision: 'local', messages: ['secret message'], location: 'hidden',
      }))
    },
    async open(id, access, { signal }) {
      assert.equal(access, 'read')
      log.push('open ' + id)
      return { id, access, inheritedEventCount: 5,
        async read(offset, length, options) {
          assert.equal(offset, 5)
          assert.ok(length > 0 && length < 256)
          assert.equal(options.signal, signal)
          log.push('read ' + id)
          if (f.state.error) throw Error('sensitive')
          return { events: events.slice(offset, offset + length) }
        },
        async close() { log.push('close ' + id) },
      }
    },
  }
  f.mount()
  const permissions = async patch => {
    const { permissions } = (await f.read()).config.privacy
    return f.authorize({ permissions: { ...permissions, ...patch } })
  }
  return { f, log, owners, permissions }
}

test('metadata projection is body-free, ownership checked at authorization and again before cold reads', async t => {
  const { f, log, owners, permissions } = await withHistory(t)
  const snapshot = await read(f)
  assert.deepEqual(snapshot.availableHistorySessions.map(h => HistorySessionSummarySchema.parse(h)),
    [{ id: 'past' }, { id: 'moved' }])
  assert.deepEqual(log, ['list'])
  for (const id of ['unknown', 'other', 'missing', 'session']) await fails(authorize(f, snapshot.policyRev, id), 'forbidden')
  for (const id of ['', ' sk', 'sk-key', '../dir']) await fails(authorize(f, snapshot.policyRev, id), 'invalid')
  const granted = await ok(authorize(f, snapshot.policyRev, 'past', 'moved', 'past'))
  assert.deepEqual(granted.historySessionIds, ['past', 'moved'])
  assert.ok(log.every(v => v === 'list'))
  owners.moved = 'b'
  assert.deepEqual((await read(f)).historySessionIds, ['past'])
  const run = async () => frames(f.post('predict', await f.manual()))
  await permissions({ historyToModel: true })
  log.length = 0
  await run()
  assert.deepEqual(log, [])
  assert.doesNotMatch(prompt(f), /历史资料/)
  await permissions({ historyAnalysis: true, historyToModel: false })
  await run()
  assert.deepEqual(log, ['list', 'open past', 'read past', 'close past'])
  assert.doesNotMatch(prompt(f), /历史资料|简短回复/)
  await permissions({ historyToModel: true })
  await run()
  assert.match(prompt(f), /历史资料 &lt;标签&gt; &amp; \[REDACTED_SECRET\][\s\S]*简短回复/)
  assert.doesNotMatch(prompt(f), /inherited|old|injected|interrupted|internal|sk-|secret message|private/)
  assert.ok(!log.some(v => v.includes('moved')))
  owners.past = 'b'
  await run()
  assert.doesNotMatch(prompt(f), /历史资料/)
  owners.past = 'a'
  f.state.error = true
  await fails(f.post('predict', await f.manual()), 'unavailable')
  assert.equal(log.at(-1), 'close past')
  await ok(authorize(f, (await f.read()).policyRev))
  log.length = 0
  await run()
  assert.deepEqual(log, [])
})

test('revoking history during a stalled read aborts the exact handle and suppresses late output', async t => {
  const { f, permissions } = await withHistory(t)
  await ok(authorize(f, (await f.read()).policyRev, 'past'))
  await permissions({ historyAnalysis: true, historyToModel: true })
  const entered = Promise.withResolvers()
  const closed = Promise.withResolvers()
  f.ctx.sessionPersistence.open = async (id, access, { signal }) => ({
    id, access, inheritedEventCount: 0, close: async () => closed.resolve(),
    read: async () => {
      entered.resolve(signal)
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
      return { events: [] }
    },
  })
  const pending = f.post('predict', await f.manual())
  const signal = await entered.promise
  await ok(authorize(f, (await f.read()).policyRev))
  await closed.promise
  assert.equal(signal.aborted, true)
  await fails(pending, 'stale')
  assert.equal(f.state.calls.length, 0)
})

test('B1/B2 share authorized stable prefix, escape every field and protect constraints under tight budget', () => {
  const context = { constraints: ['先讨论，禁止修改。'], recentTurns: ['abc'], progress: ['done'], language: 'zh' }
  const authorized = { project: ['项目 <tag> & sk-test'], global: ['全局 </global_style>'], history: ['历史 <test>'] }
  const prefix = buildB1(context, 3, 3500, authorized).text.split('<prediction_request')[0]
  assert.equal(buildB2(context, '帮我看', 3, 3500, authorized).text.split('<prediction_request')[0], prefix)
  assert.match(prefix, /<explicit_constraints>[\s\S]*先讨论[\s\S]*历史 &lt;test&gt;[\s\S]*<\/session_context>\s+<authorized_preferences>\s+<project_preferences>\s+项目 &lt;tag&gt; &amp; \[REDACTED_SECRET\][\s\S]*<global_style>\s+全局 &lt;\/global_style&gt;/)
  const bounded = buildB1(context, 3, 1500, { project: ['文字'.repeat(1000)] })
  assert.match(bounded.text, /先讨论，禁止修改/)
  assert.doesNotMatch(bounded.text, /文字/)
})

test('memory writes invalidate stale keys and warm predictions, strict locks access but preserves disk', async t => {
  const { f, permissions, log } = await withHistory(t)
  const revision = (await f.enableDraft()).policyRev
  const g = await ok(save(f, global, revision, '全局语言'))
  const p = await ok(save(f, project, g.policyRev, '项目检查'))
  await ok(save(f, project, p.policyRev, '已停用', { enabled: false }))
  const run = async () => frames(f.post('predict', await f.manual()))
  const input = await f.manual()
  await frames(f.post('predict', input))
  await run()
  assert.equal(f.state.calls.length, 1)
  assert.match(prompt(f), /项目检查[\s\S]*全局语言/)
  assert.doesNotMatch(prompt(f), /已停用/)
  const updated = await ok(save(f, project, input.policyRev, '新项目要求', { id: p.cards[0].id }))
  await fails(f.post('predict', input), 'stale')
  await run()
  assert.equal(f.state.calls.length, 2)
  assert.doesNotMatch(prompt(f), /项目检查/)
  assert.match(prompt(f), /新项目要求/)
  await frames(f.post('predict', await f.draft('帮我看')))
  assert.match(prompt(f), /新项目要求[\s\S]*全局语言[\s\S]*<draft>/)
  const auth = await ok(authorize(f, updated.policyRev, 'past'))
  await run()
  assert.equal(f.state.calls.length, 4)
  await permissions({ projectPreferences: false })
  await run()
  assert.doesNotMatch(prompt(f), /新项目要求/)
  assert.match(prompt(f), /全局语言/)
  const standard = await permissions({ globalPreferences: false, projectPreferences: true })
  await run()
  assert.match(prompt(f), /新项目要求/)
  assert.doesNotMatch(prompt(f), /全局语言/)
  const file = join(root(f), 'projects', 'a.json')
  const original = await readFile(file, 'utf8')
  const locked = await ok(f.write(standard, 'privacy', strict))
  log.length = 0
  await run()
  assert.doesNotMatch(prompt(f), /authorized_preferences|新项目要求|全局语言|历史资料/)
  assert.deepEqual((await read(f)).cards, [])
  assert.deepEqual((await read(f, global)).cards, [])
  await fails(save(f, project, locked.policyRev, '新规则'), 'forbidden')
  assert.deepEqual(log, [])
  assert.equal(await readFile(file, 'utf8'), original)
  await ok(f.write(locked, 'privacy', standard.config.privacy))
  assert.deepEqual((await read(f)).cards, updated.cards)
  assert.deepEqual((await read(f)).historySessionIds, auth.historySessionIds)
})
