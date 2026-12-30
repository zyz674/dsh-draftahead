import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../../src/host/index.ts'
import { ApiFailureSchema, PATHS, PredictionFrameSchema } from '../../src/shared/contracts.ts'

export const provider = 'deepseek-official'
export const mainModel = { provider, model: 'primary' }
export const delta = text => ({ type: 'text-delta', text })
export const stop = { type: 'finish', reason: { kind: 'stop' } }
export const suggestion = delta('{"c":"先解释一下原因。"}\n')
export const forever = new Promise(() => {})
export const headers = { host: 'localhost:4010', origin: 'http://localhost:4010', 'content-type': 'application/json' }

export function request(path, body, options = {}) {
  return new Request('http://dsh.internal' + path, {
    method: 'POST', headers, body: JSON.stringify(body), ...options,
  })
}

export async function ok(response) {
  const res = await response
  assert.equal(res.status, 200)
  return res.json()
}
export async function fails(response, code, route) {
  const res = await response
  assert.ok(res.status >= 400)
  const body = ApiFailureSchema.parse(await res.json())
  assert.deepEqual(body, route ? { code, route } : { code })
}
export async function frames(response) {
  const res = await response
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'application/x-ndjson')
  const body = await res.text()
  assert.ok(body.endsWith('\n'))
  const entries = body.trim().split('\n').map(line => PredictionFrameSchema.parse(JSON.parse(line)))
  assert.equal(entries.filter(e => e.type !== 'candidate').length, 1)
  assert.notEqual(entries.at(-1).type, 'candidate')
  return entries
}

export async function fixture(t, { editable = true, name = 'default', enabled = true } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'draftahead-test-'))
  const row = { enabled, unrelated: 'must survive' }
  const entry = { options: { id: 'draftahead' } }
  const routes = new Map()
  const listeners = new Map()
  const effects = []
  const events = []
  const session = {
    id: 'session', inheritedEventCount: 0, firstLiveSeq: 0,
    get seq() { return events.length },
    async readEvents(from, to) { return events.slice(from, to) },
  }
  const state = {
    current: { ...mainModel, apiKey: 'sk-private', reasoningEffort: 'high' },
    session, prepared: [], calls: [],
    async *stream() { yield suggestion; yield stop },
    info(provider, id) {
      return { provider, id, name: id, reasoning: { efforts: [{ id: 'high' }, { id: 'off' }] },
        apiKey: 'sk-private', headers: { cookie: 'secret' } }
    },
  }
  const editor = {
    async edit(target, change) {
      assert.equal(target, entry)
      const updated = change({ ...row }, {})
      assert.equal(updated.unrelated, row.unrelated)
      Object.assign(row, updated)
    },
  }
  const ctx = {
    fiber: { entry },
    profileContext: { home, name },
    get: key => key === 'configEditor' && editable ? editor : undefined,
    inject(deps, callback) {
      assert.deepEqual(deps, ['connection', 'sessions', 'agents', 'llm'])
      callback({ ...ctx, fiber: {} })
    },
    effect(setup) { effects.push(setup()) },
    on(key, listener) {
      assert.ok(!listeners.has(key))
      listeners.set(key, listener)
      return () => listeners.delete(key)
    },
    connection: { fetch: { register(route) {
      assert.ok(!routes.has(route.path))
      routes.set(route.path, route)
      return async () => { routes.delete(route.path) }
    } } },
    sessions: { get: id => id === session.id ? state.session : undefined },
    workspaceRegistry: { resolveBySession: id => id === session.id ? state.workspace : undefined },
    agents: { get: () => ({ session, model: { current: () => state.current } }) },
    llm: {
      listProviders: () => [{ id: provider, key: 'sk-private' }],
      listModels: async p => [state.info(p, 'primary')],
      resolveModelInfo: async (p, id) => state.info(p, id),
      async prepareCall(config, signal, configure) {
        state.prepared.push({ config, signal })
        const { provider, model, ...controls } = config
        const options = configure(Object.freeze(controls), state.info(provider, model))
        return {
          config: Object.freeze({ provider, model, ...options }),
          stream(options) {
            state.calls.push(options)
            return state.stream()
          },
        }
      },
    },
  }
  function mount() { apply(ctx, { ...row }) }
  async function dispose() {
    while (effects.length) await effects.pop()()
    assert.equal(routes.size, 0)
    assert.equal(listeners.size, 0)
  }
  t.after(async () => {
    await dispose()
    await rm(home, { force: true, recursive: true })
  })
  mount()

  async function post(endpoint, body, options) {
    const path = PATHS[endpoint]
    const response = await routes.get(path).fetch(request(path, body, options))
    assert.equal(response.headers.get('cache-control'), 'no-store')
    return response
  }
  const read = () => ok(post('settings', { op: 'read' }))
  const write = (snapshot, section, patch) => post('settings', {
    op: 'write', section, policyRev: snapshot.policyRev, value: { ...snapshot.config[section], ...patch },
  })
  const authorize = async (patch = {}) => ok(write(await read(), 'privacy', { authorizedProviders: [provider], ...patch }))
  function append(type, data) {
    const event = { seq: events.length, type, data }
    events.push(event)
    listeners.get('session/event')?.(session, event)
  }
  function start(turn = 1) {
    append('turn/start', { turn })
    append('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '只读，先不要修改。sk-private' }] })
  }
  function end(turn = 1, kind = 'completed', interrupted = false) {
    append('assistant/message', { turn, interrupted, message: { content: [
      { type: 'reasoning', text: 'internal' }, { type: 'text', text: '定位完成。' },
    ] } })
    append('turn/end', { turn, reason: { kind } })
  }
  const turn = (phase, viewId = 'view') => post('turn', { phase, sessionId: session.id, viewId })
  let counter = 0
  function input({ viewId, sessionId, turnId, policyRev }, trigger = 'manual') {
    return { requestId: 'request-' + ++counter, viewId, sessionId, turnId, policyRev,
      draftRev: 5, trigger, mode: 'next_message' }
  }
  async function manual() {
    if (!events.length) { start(); end() }
    return input(await ok(turn('latest_completed')))
  }
  async function enableDraft(line = {}) {
    const { permissions } = (await read()).config.privacy
    const snapshot = await authorize({ permissions: { ...permissions, draft: true } })
    return ok(write(snapshot, 'line', { draftContinuation: true, ...line }))
  }
  async function draft(text, trigger = 'pause', anchor) {
    return { ...input(anchor ?? await ok(turn('idle')), trigger), mode: 'draft_continuation', draft: text }
  }
  return { ctx, editor, row, home, routes, listeners, events, session, state, append, start, end,
    dispose, mount, read, write, authorize, post, turn, input, manual, enableDraft, draft }
}
