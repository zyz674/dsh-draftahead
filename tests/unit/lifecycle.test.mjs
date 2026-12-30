import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import * as plugin from 'dsh-draftahead'
import { PATHS } from '../../src/shared/constants.ts'
import { fails, fixture, forever, frames, ok, request, stop, suggestion } from './fixture.mjs'

test('built plugin mounts and unmounts with actual Cordis and mock DSH services', async () => {
  const ctx = new Context()
  const routes = new Map()
  const connection = { fetch: { register(route) {
    return ctx.effect(() => {
      routes.set(route.path, route)
      return () => { routes.delete(route.path) }
    })
  } } }
  for (const [name, value] of Object.entries({ connection, sessions: {}, agents: {}, llm: {} })) ctx.provide(name, value)
  const fiber = await ctx.plugin(plugin, {})
  try {
    assert.equal(routes.size, 7)
    assert.deepEqual([...routes.keys()].sort(), Object.values(PATHS).sort())
    await fails(routes.get(PATHS.stats).fetch(request(PATHS.stats, { op: 'read' })), 'storage_failed')
    const read = await ok(routes.get(PATHS.settings).fetch(request(PATHS.settings, { op: 'read' })))
    assert.equal(read.canEditLine, false)
    assert.equal(read.config.line.enabled, false)
  } finally {
    await fiber.dispose()
  }
  assert.equal(routes.size, 0)
})

test('built Host resolves optional Cordis workspace ownership and drops draft replay on unload', async t => {
  const f = await fixture(t)
  await f.enableDraft()
  await f.dispose()
  const ctx = new Context()
  for (const service of ['profileContext', 'workspaceRegistry', 'sessions', 'agents', 'llm']) {
    ctx.provide(service, f.ctx[service])
  }
  ctx.provide('sessionPersistence', { list: async () => [{ header: { id: 'past' }, revision: 'opaque' }] })
  ctx.provide('connection', { fetch: { register(route) {
    return ctx.effect(() => {
      f.routes.set(route.path, route)
      return () => { f.routes.delete(route.path) }
    })
  } } })
  const fiber = await ctx.plugin(plugin, f.row)
  let result
  try {
    const run = async () => frames(f.post('predict', await f.draft('请检查')))
    assert.equal((await run()).at(-1).type, 'done')
    await run()
    assert.equal(f.state.calls.length, 1)
    assert.equal((await ok(f.post('stats', { op: 'read' }))).day.requests, 1)
    f.state.workspace = { id: 'project' }
    f.ctx.workspaceRegistry.resolveBySession = id => ['session', 'past'].includes(id) ? f.state.workspace : undefined
    const memory = await ok(f.post('memory', { op: 'read', scope: 'project', sessionId: 'session' }))
    assert.deepEqual(memory.availableHistorySessions, [{ id: 'past' }])
    await run()
    assert.equal(f.state.calls.length, 2)
    f.state.stream = async function *() { yield suggestion; await forever }
    const live = await f.post('predict', await f.draft('请解释'))
    result = frames(live)
  } finally {
    await fiber.dispose()
  }
  assert.equal((await result).at(-1).code, 'stale')
  assert.equal(f.state.calls.at(-1).signal.aborted, true)
  assert.equal(f.routes.size, 0)
})

test('the same 5000 ms deadline also cancels an incomplete POST body before preparation', async t => {
  const f = await fixture(t)
  await f.authorize()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let cancelled = false
  const body = new ReadableStream({ cancel() { cancelled = true } })
  const response = f.post('predict', {}, { body, duplex: 'half' })
  t.mock.timers.tick(5000)
  await fails(response, 'timeout')
  assert.ok(cancelled)
  assert.equal(f.state.prepared.length, 0)
})

test('5000 ms is a single hard deadline spanning prepare and stalled stream, including actual AbortSignal', async t => {
  const f = await fixture(t)
  await f.authorize()
  const input = await f.manual()
  const entered = Promise.withResolvers()
  const gate = Promise.withResolvers()
  const prepare = f.ctx.llm.prepareCall
  f.ctx.llm.prepareCall = async (...args) => {
    entered.resolve(args[1])
    await gate.promise
    return prepare(...args)
  }
  f.state.stream = async function *() { yield suggestion; await forever }
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const response = f.post('predict', input)
  const signal = await entered.promise
  t.mock.timers.tick(4000)
  gate.resolve()
  const res = await response
  const result = frames(res)
  assert.equal(f.state.calls[0].signal, signal)
  t.mock.timers.tick(999)
  assert.equal(signal.aborted, false)
  t.mock.timers.tick(1)
  assert.equal(signal.aborted, true)
  const entries = await result
  assert.deepEqual(entries.map(e => e.type), ['candidate', 'error'])
  assert.equal(entries.at(-1).code, 'timeout')
})

test('timeout reaches a caller even if prepare never settles, no late invocation after revocation', async t => {
  const f = await fixture(t)
  const snapshot = await f.authorize()
  const input = await f.manual()
  const entered = Promise.withResolvers()
  f.ctx.llm.prepareCall = (config, signal) => { entered.resolve(signal); return forever }
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const pending = f.post('predict', input)
  const signal = await entered.promise
  t.mock.timers.tick(5000)
  await fails(pending, 'timeout')
  assert.ok(signal.aborted)
  t.mock.timers.reset()

  const gate = Promise.withResolvers()
  const started = Promise.withResolvers()
  f.ctx.llm.prepareCall = async (config, signal, configure) => {
    const controls = configure(config, f.state.info(config.provider, config.model))
    started.resolve(signal)
    await gate.promise
    return { config: controls, stream() { f.state.calls.push('late') } }
  }
  const waiting = f.post('predict', input)
  const late = await started.promise
  await ok(f.write(snapshot, 'privacy', { authorizedProviders: [] }))
  await fails(waiting, 'stale')
  assert.ok(late.aborted)
  gate.resolve()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(f.state.calls.length, 0)
})

for (const reason of ['disconnect', 'reader cancel', 'revoke', 'disable', 'release', 'new turn', 'unload']) {
  test(reason + ' stops the upstream signal and discards late chunks', async t => {
    const f = await fixture(t)
    const snapshot = await f.authorize()
    const input = await f.manual()
    const delayed = Promise.withResolvers()
    f.state.stream = async function *() {
      yield suggestion
      await delayed.promise
      yield { type: 'text-delta', text: '{"c":"late"}\n' }
      yield stop
    }
    const client = new AbortController()
    const response = await f.post('predict', input, { signal: client.signal })
    const reader = response.body.getReader()
    const read = async () => JSON.parse(new TextDecoder().decode((await reader.read()).value))
    assert.equal((await read()).type, 'candidate')
    const { signal } = f.state.calls[0]
    assert.equal(signal.aborted, false)
    if (reason === 'disconnect') client.abort()
    if (reason === 'reader cancel') await reader.cancel()
    if (reason === 'revoke') {
      const changed = await ok(f.write(snapshot, 'privacy', { authorizedProviders: [] }))
      assert.notEqual(changed.policyRev, input.policyRev)
      await fails(f.post('predict', input), 'stale')
    }
    if (reason === 'disable') {
      const entered = Promise.withResolvers()
      const gate = Promise.withResolvers()
      const edit = f.editor.edit
      f.editor.edit = async (...args) => { entered.resolve(); await gate.promise; return edit(...args) }
      const pending = f.write(snapshot, 'line', { enabled: false })
      await entered.promise
      assert.equal(signal.aborted, true)
      gate.resolve()
      const disabled = await ok(pending)
      assert.equal(disabled.config.line.enabled, false)
      await fails(f.turn('latest_completed'), 'forbidden')
    }
    if (reason === 'release') f.listeners.get('session/disposed')(f.session)
    if (reason === 'new turn') f.start(2)
    if (reason === 'unload') {
      const old = f.routes.get(PATHS.settings)
      await f.dispose()
      await fails(old.fetch(request(PATHS.settings, { op: 'read' })), 'unavailable')
      f.mount()
      assert.notEqual((await f.read()).policyRev, input.policyRev)
      await fails(f.post('predict', input), 'stale')
    }
    assert.equal(signal.aborted, true)
    delayed.resolve()
    if (reason !== 'reader cancel') {
      const terminal = await read()
      assert.deepEqual([terminal.type, terminal.code], ['error', 'stale'])
    }
    assert.ok((await reader.read()).done)
  })
}
