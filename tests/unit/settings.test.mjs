import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { ConfigSchema, DEFAULT_CONFIG, PATHS } from '../../src/shared/contracts.ts'
import { fails, fixture, headers, ok, provider } from './fixture.mjs'

test('six exact buffered POSTs recheck Host/Origin through the internal bridge, no-store even on rejection', async t => {
  const f = await fixture(t)
  assert.deepEqual([...f.routes.keys()].sort(), [PATHS.feedback, PATHS.memory, PATHS.models, PATHS.predict, PATHS.settings, PATHS.turn])
  for (const route of f.routes.values()) {
    assert.deepEqual(route.methods, ['POST'])
    assert.equal(route.requestBody, 'buffered')
  }
  for (const invalid of [
    { ...headers, host: '' }, { ...headers, host: 'bad/host' }, { ...headers, host: 'invalid:badport' },
    { ...headers, origin: 'null' },
    { ...headers, origin: 'http://localhost:4020' }, { ...headers, origin: 'https://evil.com' },
    { ...headers, origin: 'file://localhost:4010' }, { ...headers, origin: 'http://localhost:4010/path' },
    { ...headers, 'sec-fetch-site': 'cross-site' },
  ]) {
    for (const endpoint of ['settings', 'memory', 'feedback']) {
      await fails(f.post(endpoint, { op: 'read' }, { headers: invalid }), 'forbidden')
    }
  }
  await ok(f.post('settings', { op: 'read' }, { headers: {
    host: '[::1]:443', origin: 'https://[::1]', 'content-type': 'application/json; charset=utf-8',
  } }))
  const { origin, ...noOrigin } = headers
  await ok(f.post('settings', { op: 'read' }, { headers: noOrigin }))
  for (const options of [
    { method: 'PUT' }, { headers: { ...headers, 'content-type': 'text/plain' } },
    { headers: { ...headers, 'content-length': '65537' } }, { headers: { ...headers, 'content-length': '3' } },
    { body: ' '.repeat(65536) + '{"op":"read"}' }, { body: '{invalid' }, { body: new Uint8Array([255]) },
  ]) await fails(f.post('settings', { op: 'read' }, options), 'invalid')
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
  for (const manual of ['Enter', 'Shift+Enter', 'Ctrl+Enter', 'Meta+Enter', 'AltGraph+Enter', 'Space', 'Delete', 'a', 'Tab']) {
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
  const localFile = join(f.home, 'config', 'dsh-nextcue', 'default', 'local.json')
  const privacyFile = join(f.home, 'data', 'dsh-nextcue', 'default', 'privacy.json')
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
