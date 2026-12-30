import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { ConfigSchema, DEFAULT_CONFIG, PATHS } from '../../src/shared/contracts.ts'
import { fails, fixture, frames, headers, ok, provider, request } from './fixture.mjs'

test('seven exact buffered POSTs recheck Host/Origin through the internal bridge, no-store even on rejection', async t => {
  const f = await fixture(t)
  assert.equal(f.routes.size, 7)
  assert.deepEqual([...f.routes.keys()].sort(), Object.values(PATHS).sort())
  for (const route of f.routes.values()) {
    assert.deepEqual(route.methods, ['POST'])
    assert.equal(route.requestBody, 'buffered')
  }
  for (const invalid of [
    { ...headers, host: '' }, { ...headers, host: 'bad/host' }, { ...headers, host: 'invalid:badport' },
    { ...headers, host: 'localhost:', origin: 'http://localhost' },
    { ...headers, host: 'localhost', origin: 'http://localhost:' },
    { ...headers, origin: 'null' },
    { ...headers, origin: 'http://localhost:4020' }, { ...headers, origin: 'https://evil.com' },
    { ...headers, origin: 'file://localhost:4010' }, { ...headers, origin: 'http://localhost:4010/path' },
    { ...headers, 'sec-fetch-site': 'cross-site' }, { ...headers, 'sec-fetch-site': 'cross-site, same-origin' },
    { ...headers, 'sec-fetch-site': 'same-site' }, { ...headers, 'sec-fetch-site': 'bogus' },
    { ...headers, host: '%6cocalhost:4010' }, { ...headers, origin: 'http://%6cocalhost:4010' },
  ]) {
    for (const endpoint of Object.keys(PATHS)) {
      await fails(f.post(endpoint, { op: 'read' }, { headers: invalid }), 'forbidden')
    }
  }
  await ok(f.post('settings', { op: 'read' }, { headers: {
    host: '[::1]:443', origin: 'https://[::1]', 'content-type': 'application/json; charset=utf-8',
  } }))
  const { origin, ...noOrigin } = headers
  await ok(f.post('settings', { op: 'read' }, { headers: { ...headers, 'sec-fetch-site': 'same-origin' } }))
  await ok(f.post('settings', { op: 'read' }, { headers: noOrigin }))
  const { mode, trigger, ...key } = await f.manual()
  const valid = {
    settings: { op: 'read' }, models: {}, turn: { sessionId: key.sessionId, viewId: key.viewId, phase: 'latest_completed' },
    predict: { ...key, mode, trigger }, feedback: { ...key, index: 0, action: 'shown' },
    memory: { op: 'read', scope: 'global' }, stats: { op: 'clear' },
  }
  for (const [endpoint, path] of Object.entries(PATHS)) {
    for (const options of [
      { method: 'PUT' }, { headers: { ...headers, 'content-type': 'text/plain' } },
      { headers: { ...headers, 'content-length': '65537' } }, { headers: { ...headers, 'content-length': '3' } },
      { body: ' '.repeat(65536) + JSON.stringify(valid[endpoint]) }, { body: '{invalid' }, { body: new Uint8Array([255]) },
    ]) await fails(f.post(endpoint, valid[endpoint], options), 'invalid')
    await fails(f.post(endpoint, { ...valid[endpoint], text: 'sk-private' }), 'invalid')
    for (const suffix of ['/', '?op=read', '?', '#x']) {
      const response = await f.routes.get(path).fetch(request(path + suffix, valid[endpoint]))
      assert.equal(response.headers.get('cache-control'), 'no-store')
      await fails(response, 'invalid')
    }
  }
  assert.equal(f.state.prepared.length, 0)
})

test('reject extra fields, foreign paths, client route and authorization overrides, and dangerous shortcuts', async t => {
  const f = await fixture(t)
  await fails(f.post('settings', { op: 'read', path: 'secret' }), 'invalid')
  await fails(f.post('models', { headers: {} }), 'invalid')
  await fails(f.post('turn', { phase: 'idle', viewId: 'v', sessionId: 's', workspaceId: 'injected' }), 'invalid')
  const snapshot = await f.authorize()
  await fails(f.write(snapshot, 'line', { anything: 1 }), 'invalid')
  await fails(f.write(snapshot, 'privacy', { approvedFallbacks: [
    { provider, fromModel: 'a', toProvider: 'b', toModel: 'lite' },
  ] }), 'invalid')
  await fails(f.write(snapshot, 'privacy', { mode: 'strict' }), 'invalid')
  for (const manual of ['Enter', 'Return', 'Ctrl+Return', 'Esc', 'Shift+Enter', 'Ctrl+Enter', 'Meta+Enter',
    'AltGraph+Enter', 'Space', 'Delete', 'a', 'Tab']) {
    const shortcuts = structuredClone(snapshot.config.local.shortcuts)
    shortcuts.windows.manual = manual
    await fails(f.write(snapshot, 'local', { shortcuts }), 'invalid')
  }
  const input = await f.manual()
  for (const extra of [{ provider }, { model: 'alt' }, { permissions: {} }, { draft: 'secret' },
    { prompt: 'abc' }, { requestId: 'sk-private' }, { requestId: 'x'.repeat(257) }]) {
    await fails(f.post('predict', { ...input, ...extra }), 'invalid')
  }
  assert.equal(f.state.prepared.length, 0)
})

test('strict mode across all routes permits redacted current context and local counts but no learning or draft', async t => {
  const f = await fixture(t)
  f.state.workspace = { id: 'owned' }
  const s = await f.enableDraft()
  const permissions = Object.fromEntries(Object.keys(s.config.privacy.permissions).map(k => [k, k === 'sessionContext']))
  for (const key of Object.keys(permissions).filter(k => !permissions[k])) {
    await fails(f.write(s, 'privacy', { mode: 'strict', permissions: { ...permissions, [key]: true } }), 'invalid')
  }
  const { policyRev } = await ok(f.write(s, 'privacy', { mode: 'strict', permissions }))
  const sessionId = f.session.id
  const models = await ok(f.post('models', { sessionId }))
  assert.equal(models.current.provider, provider)
  assert.doesNotMatch(JSON.stringify(models), /sk-private|headers|apiKey/)
  await fails(f.turn('idle'), 'forbidden')
  const input = await f.manual()
  await fails(f.post('predict', { ...input, mode: 'draft_continuation', draft: 'private-draft' }), 'forbidden')
  const project = { scope: 'project', sessionId }
  await fails(f.post('memory', { op: 'save', ...project, policyRev, rule: '项目偏好', enabled: true }), 'forbidden')
  await fails(f.post('memory', { op: 'authorize_history', sessionId, policyRev, historySessionIds: ['past'] }), 'forbidden')
  assert.deepEqual(await ok(f.post('memory', { op: 'read', ...project })),
    { policyRev, cards: [], historySessionIds: [], availableHistorySessions: [] })
  await frames(f.post('predict', input))
  const { mode, trigger, ...key } = input
  for (const action of ['shown', 'accept']) {
    assert.deepEqual(await ok(f.post('feedback', { ...key, index: 0, action })), { recorded: true })
  }
  f.append('turn/start', { turn: 2 })
  f.append('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '改写 sk-private' }] })
  f.end(2)
  const result = await ok(f.post('stats', { op: 'read' }))
  assert.equal(result.day.outcomes.accepted_edited, 1)
  assert.doesNotMatch(JSON.stringify(result), /只读|改写|sk-private|requestId/)
  await f.dispose()
  assert.equal(f.state.calls.length, 1)
  assert.doesNotMatch(JSON.stringify(f.state.calls), /private-draft|sk-private|authorized_preferences|authorized_history/)
  await assert.rejects(readFile(join(f.home, 'data', 'dsh-draftahead', 'default', 'memory', 'projects', 'owned.json')),
    { code: 'ENOENT' })
})

test('default disabled, settings write one section at a time, CAS and independent remount persistence', async t => {
  const f = await fixture(t, { enabled: false })
  const initial = await f.read()
  assert.deepEqual(ConfigSchema.parse(initial.config), DEFAULT_CONFIG)
  assert.equal(initial.canEditLine, true)
  await fails(f.turn('running'), 'forbidden')
  const concurrent = await Promise.all([
    f.write(initial, 'privacy', { authorizedProviders: [provider] }),
    f.write(initial, 'privacy', { authorizedProviders: [provider] }),
  ])
  assert.deepEqual(concurrent.map(r => r.status).sort(), [200, 409])
  const consent = await ok(concurrent.find(r => r.ok))
  await fails(concurrent.find(r => !r.ok), 'stale')
  await fails(f.write(initial, 'line', { enabled: true }), 'stale')
  const on = await ok(f.write(consent, 'line', { enabled: true }))
  assert.equal(f.row.enabled, true)
  assert.equal(f.row.unrelated, 'must survive')
  assert.ok(!('privacy' in f.row || 'local' in f.row))
  assert.notEqual(on.policyRev, consent.policyRev)
  const final = await ok(f.write(on, 'local', { learningPaused: true }))
  const localFile = join(f.home, 'config', 'dsh-draftahead', 'default', 'local.json')
  const privacyFile = join(f.home, 'data', 'dsh-draftahead', 'default', 'privacy.json')
  assert.deepEqual(JSON.parse(await readFile(localFile)), final.config.local)
  assert.deepEqual(JSON.parse(await readFile(privacyFile)), final.config.privacy)
  await f.dispose()
  f.mount()
  const restored = await f.read()
  assert.deepEqual(restored.config, final.config)
  assert.notEqual(restored.policyRev, final.policyRev)
  await f.dispose()
  await writeFile(privacyFile, 'invalid sk-private')
  f.mount()
  await fails(f.post('settings', { op: 'read' }), 'storage_failed')
  await fails(f.turn('running'), 'storage_failed')
})

test('missing configEditor leaves privacy and local writable, missing profile cannot reuse a different home', async t => {
  const f = await fixture(t, { editable: false })
  const settings = await f.read()
  assert.equal(settings.canEditLine, false)
  await fails(f.write(settings, 'line', { enabled: false }), 'unavailable')
  const updated = await f.authorize()
  await ok(f.write(updated, 'local', { learningPaused: true }))
  await f.dispose()
  f.ctx.profileContext.name = '../other'
  f.mount()
  const isolated = await f.read()
  assert.deepEqual(isolated.config.privacy.authorizedProviders, [])
  await fails(f.write(isolated, 'privacy', { authorizedProviders: [provider] }), 'storage_failed')
})

test('storage failures and disabled permissions never authorize a prediction or expose errors', async t => {
  const f = await fixture(t)
  const snapshot = await f.authorize()
  f.editor.edit = async () => { throw new Error('sk-private') }
  await fails(f.write(snapshot, 'line', { enabled: false }), 'storage_failed')
  assert.equal((await f.read()).config.line.enabled, true)
  await f.authorize({ permissions: { ...snapshot.config.privacy.permissions, sessionContext: false } })
  f.session.readEvents = async () => assert.fail('no material should be read')
  await fails(f.turn('running'), 'forbidden')
  await fails(f.turn('latest_completed'), 'forbidden')
  assert.equal(f.state.prepared.length, 0)
})

test('a successful line edit that remounts the Loader scope requires a fresh snapshot', async t => {
  const f = await fixture(t)
  const snapshot = await f.authorize()
  const edit = f.editor.edit
  f.editor.edit = async (...args) => {
    await edit(...args)
    await f.dispose()
    f.mount()
  }
  await fails(f.write(snapshot, 'line', { nextMessage: false }), 'stale')
  const reloaded = await f.read()
  assert.notEqual(reloaded.policyRev, snapshot.policyRev)
  assert.equal(reloaded.config.line.nextMessage, false)
  await fails(f.turn('running'), 'forbidden')
  await fails(f.turn('idle'), 'forbidden')
})
