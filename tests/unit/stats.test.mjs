import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { aggregate, budgetStatus, estimateCost, periods, readUsage } from '../../src/core/billing.ts'
import { PATHS } from '../../src/shared/constants.ts'
import { delta, fails, fixture, forever, frames, mainModel, ok, provider, stop, suggestion } from './fixture.mjs'

const usage = { inputTokens: 40, cacheReadTokens: 20, cacheWriteTokens: 10, outputTokens: 30 }
const missing = Object.fromEntries(Object.keys(usage).map(k => [k, 'unknown']))
const empty = Object.fromEntries(Object.keys(usage).map(k => [k, 0]))
const rates = { inputTokens: 2, cacheReadTokens: 1, cacheWriteTokens: 4, outputTokens: 8 }
const price = { verified: true, currency: 'CNY', perMillion: rates } // Synthetic unit rates only.
const cost = { kind: 'estimated', currency: 'CNY', amount: 380 / 1_000_000 }
const limit = { requests: null, tokens: null, amount: null }
const budget = (day = {}, month = {}, alertFraction = 0.5) => ({
  day: { ...limit, ...day }, month: { ...limit, ...month }, alertFraction, currency: 'CNY',
})
const configure = async (f, value) => ok(f.write(await f.read(), 'local', { budget: value }))
const stats = (f, op = 'read') => ok(f.post('stats', { op }))
const ledger = f => join(f.home, 'data', 'dsh-draftahead', 'default', 'ledger.json')
const display = f => join(f.home, 'state', 'dsh-draftahead', 'default', 'stats.json')
const snapshot = usage => ({ type: 'usage', usage })
const predict = async f => frames(f.post('predict', await f.manual()))
const paused = async response => {
  const res = await response
  assert.equal(res.status, 429)
  await fails(res, 'budget_paused')
}

test('read only the four independent counters, propagate each missing field through aggregation', () => {
  assert.deepEqual(readUsage(), missing)
  assert.deepEqual(readUsage({ totalTokens: 230, reasoningTokens: 99 }), missing)
  assert.deepEqual(readUsage({ ...usage, totalTokens: 230, reasoningTokens: 99 }), usage)
  for (const key of Object.keys(usage)) {
    for (const bad of [0, -1, 0.5, NaN, Infinity, 2 ** 53, null, undefined, '1']) {
      const partial = readUsage({ ...usage, [key]: bad })
      assert.deepEqual(partial, { ...usage, [key]: 'unknown' })
      assert.equal(estimateCost(partial, price), 'unknown')
      const sum = aggregate([{ usage: partial, cost: 'unknown' }, { usage, cost }])
      assert.equal(sum.requests, 2)
      assert.equal(sum.cost, 'unknown')
      for (const k of Object.keys(usage)) assert.equal(sum.usage[k], k === key ? 'unknown' : 2 * usage[k])
    }
  }
  assert.deepEqual(aggregate([]), { requests: 0, usage: missing, cost: 'unknown' })
})

test('synthetic rates require verified positive prices, matching currency and complete usage', () => {
  assert.deepEqual(estimateCost(usage, price), cost)
  assert.equal(estimateCost(usage, price, 'USD'), 'unknown')
  for (const table of [undefined, { ...price, verified: false }, { ...price, currency: '' }, { ...price, perMillion: undefined },
    { ...price, perMillion: empty }, ...[0, NaN, Infinity, -2, undefined].map(n =>
      ({ ...price, perMillion: { ...rates, cacheWriteTokens: n } }))]) {
    assert.equal(estimateCost(usage, table), 'unknown')
  }
  const entry = { usage, cost }
  assert.deepEqual(aggregate([entry, entry]).cost, { ...cost, amount: 2 * cost.amount })
  assert.equal(aggregate([entry], 'USD').cost, 'unknown')
  assert.equal(aggregate([entry, { usage, cost: 'unknown' }]).cost, 'unknown')
  assert.equal(aggregate([entry, { usage, cost: { ...cost, currency: 'USD' } }]).cost, 'unknown')
})

test('budget priority uses all four counters once, unknown never masks a provably reached limit', () => {
  const rows = [{ usage, cost }]
  assert.equal(budgetStatus(rows, null, 'day'), 'off')
  assert.equal(budgetStatus(rows, budget({}, { requests: 1 }), 'day'), 'off')
  assert.equal(budgetStatus(rows, budget({}, { requests: 1 }), 'month'), 'paused')
  assert.equal(budgetStatus(rows, budget({ tokens: 200 }), 'day'), 'warning')
  assert.equal(budgetStatus(rows, budget({ tokens: 200 }, {}, null), 'day'), 'active')
  assert.equal(budgetStatus(rows, budget({ tokens: 100 }), 'day'), 'paused')
  assert.equal(budgetStatus(rows, budget({ amount: cost.amount }), 'day'), 'paused')
  assert.equal(budgetStatus(rows, budget({ amount: cost.amount * 2 }), 'day'), 'warning')
  assert.equal(budgetStatus(rows, { ...budget({ amount: cost.amount }), currency: 'USD' }, 'day'), 'unknown')
  rows.push({ usage: missing, cost: 'unknown' })
  for (const limits of [{ tokens: 200 }, { amount: 10 }]) {
    assert.equal(budgetStatus(rows, budget(limits), 'day'), 'unknown')
    assert.equal(budgetStatus(rows, budget({ ...limits, requests: 2 }), 'day'), 'paused')
  }
  assert.equal(budgetStatus(rows, budget({ tokens: 100 }), 'day'), 'paused')
  assert.equal(budgetStatus(rows, budget({ amount: cost.amount }), 'day'), 'paused')
})

test('prediction stream replaces cumulative usage, excludes chat, preflight and LRU, projects only effective route', async t => {
  const f = await fixture(t)
  await fails(f.post('predict', await f.manual()), 'provider_unauthorized', mainModel)
  const info = f.state.info
  f.state.info = (p, id) => id === 'primary' ? { provider: p, id } : { ...info(p, id), cost: rates }
  await f.authorize({ approvedFallbacks: [{ provider, fromModel: 'primary', toModel: 'lite' }] })
  f.events.find(e => e.type === 'assistant/message').data.usage = { ...usage, inputTokens: 99999 }
  f.state.stream = async function *() {
    yield snapshot({ ...usage, outputTokens: 2 })
    yield suggestion
    yield snapshot({ ...usage, reasoningTokens: 27, totalTokens: 100, secret: 'sk-private' })
    yield stop
  }
  const first = await f.manual()
  await frames(f.post('predict', first))
  await predict(f)
  const result = await stats(f)
  assert.deepEqual(Object.keys(result).sort(), ['day', 'month'])
  for (const period of Object.values(result)) {
    assert.deepEqual(period, {
      period: period.period, requests: 1, usage, cost: 'unknown', budget: 'off', pending: 0,
      outcomes: { accepted_verbatim: 0, accepted_edited: 0, partial_accepted: 0, dismissed_or_ignored: 0 },
    })
  }
  assert.equal(f.state.calls.length, 1)
  const raw = await readFile(ledger(f), 'utf8')
  assert.doesNotMatch(raw, /sk-private|secret|只读|解释一下|sessionId|viewId|reasoning|totalTokens|99999/)
  const [entry] = JSON.parse(raw)
  assert.equal(entry.requestId, first.requestId)
  assert.equal(entry.pending, false)
  assert.deepEqual(entry.route, { provider, model: 'lite' })
  assert.deepEqual(entry.usage, usage)
  assert.deepEqual((await readdir(join(ledger(f), '..'))).sort(), ['ledger.json', 'privacy.json'])
  if (process.platform !== 'win32') assert.equal((await stat(ledger(f))).mode & 0o777, 0o600)
  await f.dispose()
  f.mount()
  assert.deepEqual(await stats(f), result)
})

test('silence, refusal, empty or malformed events never restore old fields or estimate from token totals', async t => {
  const f = await fixture(t)
  await f.authorize()
  const partial = { inputTokens: 37, outputTokens: 0, totalTokens: 100 }
  const silent = delta('{"none":true}\n')
  const cases = [
    [[silent, snapshot(usage), stop], 'none', usage],
    [[snapshot(usage), snapshot(partial), { type: 'finish', reason: { kind: 'error' } }], 'error', { ...missing, inputTokens: 37 }],
    [[snapshot(usage), snapshot(undefined), suggestion, stop], 'done', missing],
    [[suggestion, stop], 'done', missing],
    [[snapshot(usage), delta('bad\n')], 'error', usage],
  ]
  for (const [i, [chunks, type, expected]] of cases.entries()) {
    f.start(i + 1)
    f.end(i + 1)
    f.state.stream = async function *() { yield* chunks }
    assert.equal((await predict(f)).at(-1).type, type)
    await stats(f)
    const records = JSON.parse(await readFile(ledger(f)))
    assert.equal(records.length, i + 1)
    assert.equal(records[i].pending, false)
    assert.deepEqual(records[i].usage, expected)
    assert.equal(records[i].cost, 'unknown')
  }
  assert.deepEqual((await stats(f)).month.usage, missing)
})

for (const cause of ['timeout', 'abort', 'unload', 'reader']) {
  test('latest usage settles once despite an unresponsive upstream on ' + cause, async t => {
    const f = await fixture(t)
    await f.authorize()
    f.state.stream = async function *() { yield snapshot(usage); yield suggestion; await forever }
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const controller = new AbortController()
    const res = await f.post('predict', await f.manual(), { signal: controller.signal })
    const reader = res.body.getReader()
    assert.equal((await reader.read()).done, false)
    const [reservation] = JSON.parse(await readFile(ledger(f)))
    assert.equal(reservation.pending, true)
    assert.deepEqual(reservation.usage, missing)
    if (cause === 'timeout') t.mock.timers.tick(5000)
    if (cause === 'abort') controller.abort()
    if (cause === 'reader') await reader.cancel()
    if (cause === 'unload') { await f.dispose(); f.mount() }
    if (cause !== 'reader') {
      const terminal = JSON.parse(new TextDecoder().decode((await reader.read()).value))
      assert.equal(terminal.code, cause === 'timeout' ? 'timeout' : 'stale')
    }
    assert.equal((await reader.read()).done, true)
    assert.ok(f.state.calls[0].signal.aborted)
    const { day } = await stats(f)
    assert.equal(day.requests, 1)
    assert.deepEqual(day.usage, usage)
    assert.equal(JSON.parse(await readFile(ledger(f)))[0].pending, false)
  })
}

test('selection drift between durable reservation and dispatch rolls back only the unused slot', async t => {
  const f = await fixture(t)
  await f.authorize()
  await configure(f, budget({ requests: 1 }))
  const original = f.ctx.agents.get
  f.ctx.agents.get = () => ({
    session: f.session,
    model: { current: () => existsSync(ledger(f)) ? { provider, model: 'other' } : mainModel },
  })
  await fails(f.post('predict', await f.manual()), 'stale')
  assert.equal(f.state.calls.length, 0)
  const { day } = await stats(f)
  assert.equal(day.requests, 0)
  assert.equal(day.budget, 'active')
  f.ctx.agents.get = original
  await predict(f)
  assert.equal((await stats(f)).day.budget, 'paused')
})

test('a repeated request ID cannot dispatch a second charge on a cache miss', async t => {
  const f = await fixture(t)
  await f.authorize()
  const first = await f.manual()
  await frames(f.post('predict', first))
  f.start(2)
  f.end(2)
  await fails(f.post('predict', { ...await f.manual(), requestId: first.requestId }), 'stale')
  assert.equal((await stats(f)).month.requests, 1)
  assert.equal(f.state.calls.length, 1)
})

test('eight concurrent views share the last reservation, even while the first stream is pending', async t => {
  const f = await fixture(t)
  await f.authorize()
  await configure(f, budget({ requests: 1, tokens: 1000 }, { amount: 10 }))
  f.start()
  f.end()
  const keys = await Promise.all(Array.from({ length: 8 }, async (_, i) =>
    f.input(await ok(f.turn('latest_completed', 'window-' + i)))))
  f.state.stream = async function *() { yield suggestion; await forever }
  const responses = await Promise.all(keys.map(key => f.post('predict', key)))
  assert.equal(responses.filter(r => r.ok).length, 1)
  for (const r of responses.filter(r => !r.ok)) await paused(r)
  const { day, month } = await stats(f)
  assert.equal(day.requests, 1)
  assert.equal(day.budget, 'paused')
  assert.equal(month.budget, 'unknown')
  assert.deepEqual(day.usage, missing)
  assert.equal(f.state.calls.length, 1)
  await responses.find(r => r.ok).body.cancel()
})

test('warning then pause excludes replay and stops automatic, manual and cached predictions before prepare', async t => {
  const f = await fixture(t)
  await f.enableDraft()
  await configure(f, budget({ requests: 2 }))
  const run = async text => frames(f.post('predict', await f.draft(text)))
  assert.equal((await stats(f)).day.budget, 'active')
  await run('第一句话')
  await run('第一句话')
  assert.equal((await stats(f)).day.budget, 'warning')
  await run('第二句话')
  assert.equal((await stats(f)).day.budget, 'paused')
  const prepared = f.state.prepared.length
  for (const trigger of ['pause', 'manual']) await paused(f.post('predict', await f.draft('第二句话', trigger)))
  f.start()
  const live = await ok(f.turn('running'))
  f.end()
  await paused(f.post('predict', f.input(live, 'completed')))
  await paused(f.post('predict', await f.manual()))
  assert.equal(f.state.prepared.length, prepared)
  assert.equal(f.state.calls.length, 2)
  assert.equal(f.events.length, 4)
})

test('unknown usage and price remain explicit, request limit survives clear, disable, restart and policy edits', async t => {
  const f = await fixture(t)
  await f.authorize()
  await configure(f, budget({ amount: 5 }, { tokens: 200, requests: 2 }))
  await predict(f)
  const result = await stats(f)
  assert.equal(result.day.budget, 'unknown')
  assert.equal(result.month.budget, 'unknown')
  const before = await readFile(ledger(f), 'utf8')
  const reset = await stats(f, 'clear')
  assert.equal(await readFile(ledger(f), 'utf8'), before)
  assert.equal(reset.day.requests, 0)
  assert.deepEqual(reset.day.usage, missing)
  assert.equal(reset.day.cost, 'unknown')
  assert.equal(reset.month.budget, 'unknown')
  const disabled = await ok(f.write(await f.read(), 'line', { enabled: false }))
  await ok(f.write(disabled, 'line', { enabled: true }))
  await predict(f)
  assert.equal((await stats(f)).month.requests, 1)
  assert.equal((await stats(f, 'clear')).month.budget, 'paused')
  await f.dispose()
  f.mount()
  await paused(f.post('predict', await f.manual()))
  const after = await stats(f)
  assert.equal(after.month.requests, 0)
  assert.equal(after.month.budget, 'paused')
  assert.equal(f.state.calls.length, 2)
  await configure(f, null)
  await predict(f)
  assert.equal((await stats(f)).month.requests, 1)
})

test('same-millisecond clear hides pending calls and old outcomes even if settlement follows clear', async t => {
  const f = await fixture(t)
  await f.authorize()
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 5, 30, 16).getTime() })
  await configure(f, budget({ tokens: 200 }))
  const gate = Promise.withResolvers()
  f.state.stream = async function *() { yield suggestion; await gate.promise; yield snapshot(usage); yield stop }
  const input = await f.manual()
  const reader = (await f.post('predict', input)).body.getReader()
  await reader.read()
  const { mode, trigger, ...key } = input
  const report = action => ok(f.post('feedback', { ...key, index: 0, action }))
  await report('shown')
  assert.equal((await stats(f)).day.pending, 1)
  await stats(f, 'clear')
  assert.equal((await report('dismiss')).recorded, false)
  gate.resolve()
  while (!(await reader.read()).done) {}
  assert.equal((await stats(f)).day.budget, 'warning')
  f.start(2)
  f.end(2)
  await predict(f)
  const { day } = await stats(f)
  assert.equal(day.requests, 1)
  assert.deepEqual(day.usage, usage)
  assert.equal(day.budget, 'paused')
  assert.equal(day.outcomes.dismissed_or_ignored, 0)
  await paused(f.post('predict', await f.manual()))
})

test('local midnight switches day then month, outcomes stay with shown and billing with dispatch', async t => {
  const f = await fixture(t)
  await f.authorize()
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2028, 1, 28, 23, 59, 59).getTime() })
  assert.deepEqual(periods(new Date()), { day: '2028-02-28', month: '2028-02' })
  await configure(f, budget({ requests: 1 }, { requests: 2 }))
  const gate = Promise.withResolvers()
  f.state.stream = async function *() { yield suggestion; await gate.promise; yield snapshot(usage); yield stop }
  const { mode, trigger, ...key } = await f.manual()
  const res = await f.post('predict', { ...key, mode, trigger })
  const reader = res.body.getReader()
  await reader.read()
  const report = action => ok(f.post('feedback', { ...key, action, index: 0 }))
  await report('shown')
  assert.equal((await stats(f)).day.budget, 'paused')
  t.mock.timers.tick(1000)
  await report('partial')
  gate.resolve()
  while (!(await reader.read()).done) {}
  const next = await stats(f)
  assert.deepEqual([next.day.period, next.day.requests, next.day.budget], ['2028-02-29', 0, 'active'])
  assert.equal(next.day.outcomes.partial_accepted, 0)
  assert.equal(next.month.outcomes.partial_accepted, 1)
  assert.equal(next.month.pending, 0)
  assert.deepEqual(next.month.usage, usage)
  f.start(2)
  f.end(2)
  await predict(f)
  assert.equal((await stats(f)).month.budget, 'paused')
  t.mock.timers.tick(86400000)
  const march = await stats(f)
  assert.deepEqual([march.day.period, march.month.period, march.month.requests], ['2028-03-01', '2028-03', 0])
  assert.equal(march.month.budget, 'active')
  assert.equal(march.month.outcomes.partial_accepted, 0)
  await predict(f)
})

test('four mutually exclusive outcomes plus pending persist independently of learning and memory erasure', async t => {
  const f = await fixture(t)
  await f.authorize()
  await ok(f.write(await f.read(), 'local', { learningPaused: true }))
  for (const action of ['verbatim', 'edited', 'partial', 'dismiss', 'pending']) {
    const input = await f.manual()
    await frames(f.post('predict', input))
    const { mode, trigger, ...key } = input
    const report = action => ok(f.post('feedback', { ...key, action, index: 0 }))
    assert.equal((await report('shown')).recorded, true)
    assert.equal((await report('shown')).recorded, false)
    if (action === 'pending') continue
    const full = action === 'verbatim' || action === 'edited'
    assert.ok((await report(full ? 'accept' : action)).recorded)
    if (full) {
      const text = action === 'edited' ? '完全改写 sk-private' : '先解释一下原因。'
      const turn = action === 'edited' ? 3 : 2
      f.append('turn/start', { turn })
      f.append('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text }] })
      f.end(turn)
    }
    assert.equal((await report('ignore')).recorded, false)
  }
  await ok(f.post('memory', { op: 'clear_all', policyRev: (await f.read()).policyRev }))
  await f.dispose()
  f.mount()
  const result = await stats(f)
  for (const p of Object.values(result)) {
    assert.equal(p.pending, 1)
    assert.deepEqual(p.outcomes, {
      accepted_verbatim: 1, accepted_edited: 1, partial_accepted: 1, dismissed_or_ignored: 1,
    })
  }
  const raw = await readFile(display(f), 'utf8')
  assert.doesNotMatch(raw, /sessionId|draft|workspace|diff|解释|改写|sk-private|viewId|policyRev/)
  const clear = await stats(f, 'clear')
  assert.equal(clear.day.pending, 0)
  assert.deepEqual(Object.values(clear.month.outcomes), [0, 0, 0, 0])
})

test('a cached replay with a reused ID cannot settle a pending sample from an earlier mount', async t => {
  const f = await fixture(t)
  await f.authorize()
  const input = await f.manual()
  const issue = async request => {
    await frames(f.post('predict', request))
    const { mode, trigger, ...key } = request
    return action => ok(f.post('feedback', { ...key, action, index: 0 }))
  }
  const original = await issue(input)
  assert.ok((await original('shown')).recorded)
  await f.dispose()
  f.mount()
  await predict(f)
  const replay = await issue({ ...await f.manual(), requestId: input.requestId })
  assert.equal((await replay('shown')).recorded, false)
  assert.equal((await replay('partial')).recorded, false)
  assert.equal((await stats(f)).day.pending, 1)
})

test('a restart with an unresolved reservation preserves its request and never fabricates free use', async t => {
  const f = await fixture(t)
  await f.authorize()
  await configure(f, budget({ requests: 1 }, { tokens: 1000 }))
  f.state.stream = async function *() { yield suggestion; await forever }
  const live = await f.post('predict', await f.manual())
  const interrupted = await readFile(ledger(f))
  assert.equal(JSON.parse(interrupted)[0].pending, true)
  await live.body.cancel()
  await f.dispose()
  // Simulate a process crash by restoring the exact pre-settlement file in this temporary profile.
  await writeFile(ledger(f), interrupted)
  f.mount()
  const { day, month } = await stats(f)
  assert.deepEqual([day.requests, day.budget, month.budget], [1, 'paused', 'unknown'])
  assert.deepEqual(day.usage, missing)
  assert.equal(day.cost, 'unknown')
  await paused(f.post('predict', await f.manual()))
  assert.equal(f.state.calls.length, 1)
})

test('profile separation, invalid stats bodies and a damaged ledger cannot silently erase a limit', async t => {
  const f = await fixture(t)
  await f.authorize()
  await configure(f, budget({ requests: 1 }))
  await predict(f)
  for (const op of ['reset', 'delete', null, 0]) await fails(f.post('stats', { op }), 'invalid')
  const route = f.routes.get(PATHS.stats)
  await f.dispose()
  f.ctx.profileContext.name = 'second'
  f.mount()
  assert.notEqual(f.routes.get(PATHS.stats), route)
  assert.equal((await stats(f)).day.requests, 0)
  await f.dispose()
  f.ctx.profileContext.name = 'default'
  f.mount()
  await paused(f.post('predict', await f.manual()))
  await writeFile(ledger(f), 'broken sk-private')
  await fails(f.post('stats', { op: 'read' }), 'storage_failed')
  await fails(f.post('stats', { op: 'clear' }), 'storage_failed')
  await fails(f.post('predict', await f.manual()), 'storage_failed')
  assert.equal(f.state.calls.length, 1)
})
