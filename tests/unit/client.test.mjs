import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { buildNextMessagePredictPayload, createClientApi } from '../../src/client/api.ts'
import { isApiFailure, isPredictionFrame } from '../../src/client/guards.ts'
import { evaluateOverlayKeydown, IME_POST_COMPOSITION_GUARD_MS, isImeComposing } from '../../src/client/keymap.ts'
import { consumePredictionStream } from '../../src/client/ndjson.ts'
import { NextMessageOverlayController } from '../../src/client/overlay-controller.ts'
import { NextCueClientStore } from '../../src/client/store.ts'
import { DEFAULT_CONFIG, PATHS } from '../../src/shared/constants.ts'
import { delta, fixture, forever, headers, mainModel, ok, provider, request, stop, suggestion } from './fixture.mjs'

const baseKey = {
  requestId: 'req-1',
  viewId: 'view-1',
  sessionId: 'session',
  turnId: 'turn-1',
  policyRev: 'pol-1',
  draftRev: 0,
}

function streamFromChunks(chunks, onCancel) {
  let index = 0
  return new ReadableStream({
    pull(controller) {
      if (index < chunks.length) {
        controller.enqueue(chunks[index++])
      } else {
        controller.close()
      }
    },
    cancel() {
      onCancel?.()
    },
  })
}

test('NDJSON decoder handles multi-byte UTF-8 Chinese split across 1-byte chunks and streams candidate 0 immediately', async () => {
  const encoder = new TextEncoder()
  const frame0 = encoder.encode(JSON.stringify({ ...baseKey, type: 'candidate', index: 0, text: '先核对接口变更，暂时不要改代码。' }) + '\n')
  const frame1 = encoder.encode(JSON.stringify({ ...baseKey, type: 'candidate', index: 1, text: '给出影响范围清单。' }) + '\n')
  const done = encoder.encode(JSON.stringify({ ...baseKey, type: 'done', count: 2 }) + '\n')

  const gate = Promise.withResolvers()
  const firstSeen = Promise.withResolvers()
  const received = []

  const body = new ReadableStream({
    async start(controller) {
      // Split frame0 one single byte at a time to stress multi-byte UTF-8 boundary handling.
      for (const byte of frame0) {
        controller.enqueue(new Uint8Array([byte]))
      }
      await gate.promise
      controller.enqueue(frame1)
      controller.enqueue(done)
      controller.close()
    },
  })

  const pending = consumePredictionStream(body, baseKey, {
    onCandidate(candidate) {
      received.push(candidate)
      if (received.length === 1) firstSeen.resolve(candidate)
    },
  })

  const first = await firstSeen.promise
  assert.equal(first.index, 0)
  assert.equal(first.text, '先核对接口变更，暂时不要改代码。')
  assert.equal(received.length, 1)

  gate.resolve()
  const result = await pending
  assert.deepEqual(result, { kind: 'done', count: 2 })
  assert.equal(received.length, 2)
  assert.equal(received[1].text, '给出影响范围清单。')
})

test('NDJSON decoder enforces all 6 RequestKey fields, exclusive terminal frames, and cancels reader on protocol violation or abort', async () => {
  const enc = line => new TextEncoder().encode(line)

  // Every single one of the 6 RequestKey fields must strictly match.
  for (const [field, badValue] of [
    ['requestId', 'other-req'],
    ['viewId', 'other-view'],
    ['sessionId', 'other-session'],
    ['turnId', 'other-turn'],
    ['policyRev', 'other-pol'],
    ['draftRev', 99],
  ]) {
    let canceled = false
    const badFrame = { ...baseKey, [field]: badValue, type: 'candidate', index: 0, text: '你好' }
    assert.equal(isPredictionFrame(badFrame, baseKey), false)
    const body = streamFromChunks([enc(JSON.stringify(badFrame) + '\n'), enc('extra\n')], () => { canceled = true })
    const res = await consumePredictionStream(body, baseKey, { onCandidate: () => assert.fail('must not emit mismatched frame') })
    assert.deepEqual(res, { kind: 'error', failure: { code: 'invalid_stream' } })
    assert.equal(canceled, true)
  }

  // Malformed / protocol-breaking sequences: non-sequential index, none after candidate, wrong done count, missing terminal, trailing bytes after terminal.
  const badSequences = [
    [JSON.stringify({ ...baseKey, type: 'candidate', index: 1, text: 'skip 0' }) + '\n'],
    [
      JSON.stringify({ ...baseKey, type: 'candidate', index: 0, text: 'ok' }) + '\n',
      JSON.stringify({ ...baseKey, type: 'none' }) + '\n',
    ],
    [
      JSON.stringify({ ...baseKey, type: 'candidate', index: 0, text: 'ok' }) + '\n',
      JSON.stringify({ ...baseKey, type: 'done', count: 2 }) + '\n',
    ],
    [JSON.stringify({ ...baseKey, type: 'candidate', index: 0, text: 'no terminal' }) + '\n'],
    [
      JSON.stringify({ ...baseKey, type: 'none' }) + '\n',
      JSON.stringify({ ...baseKey, type: 'done', count: 1 }) + '\n',
    ],
    [JSON.stringify({ ...baseKey, type: 'none' })], // missing trailing newline
  ]

  for (const seq of badSequences) {
    const res = await consumePredictionStream(streamFromChunks(seq.map(enc)), baseKey, { onCandidate: () => {} })
    assert.deepEqual(res, { kind: 'error', failure: { code: 'invalid_stream' } })
  }

  // Route-scoped error terminal frame decodes cleanly and preserves exact ModelRef.
  const routeErr = { ...baseKey, type: 'error', code: 'reasoning_unconfirmed', route: mainModel }
  const routeRes = await consumePredictionStream(
    streamFromChunks([enc(JSON.stringify(routeErr) + '\n')]),
    baseKey,
    { onCandidate: () => {} },
  )
  assert.deepEqual(routeRes, { kind: 'error', failure: { code: 'reasoning_unconfirmed', route: mainModel } })

  // Abort mid-stream cancels reader immediately.
  const abortController = new AbortController()
  let streamCanceled = false
  const stalled = new ReadableStream({
    start(controller) {
      controller.enqueue(enc(JSON.stringify({ ...baseKey, type: 'candidate', index: 0, text: '第一条' }) + '\n'))
    },
    cancel() {
      streamCanceled = true
    },
  })
  const firstCandidate = Promise.withResolvers()
  const streamPromise = consumePredictionStream(stalled, baseKey, {
    signal: abortController.signal,
    onCandidate: c => firstCandidate.resolve(c),
  })
  await firstCandidate.promise
  abortController.abort()
  assert.deepEqual(await streamPromise, { kind: 'aborted' })
  assert.equal(streamCanceled, true)
})

test('API client hides non-JSON host auth errors and never leaks TurnAnchor.phase into /predict payload', async () => {
  const payload = buildNextMessagePredictPayload(baseKey, 'completed')
  assert.equal('phase' in payload, false)
  assert.equal('draft' in payload, false)
  assert.equal(payload.mode, 'next_message')
  assert.equal(payload.trigger, 'completed')

  assert.equal(isApiFailure({ code: 'provider_unauthorized', route: mainModel }), true)
  assert.equal(isApiFailure({ code: 'provider_unauthorized' }), false)
  assert.equal(isApiFailure({ code: 'timeout', route: mainModel }), false)

  const api = createClientApi(async () => new Response('<html>401 Unauthorized secret</html>', {
    status: 401,
    headers: { 'Content-Type': 'text/html' },
  }))
  const res = await api.readSettings()
  assert.deepEqual(res, { ok: false, status: 401, failure: null })
})

test('5-layer Chinese IME guard, trigger menu yield, running Escape, send-key redlines, and empty-preview yield', () => {
  const baseEvent = {
    key: 'Tab',
    keyCode: 9,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    isComposing: false,
    defaultPrevented: false,
    getModifierState: () => false,
  }
  const makeInput = (overrides = {}) => ({
    enabled: true,
    phase: 'plain',
    hasClaim: false,
    isFocused: true,
    sessionRunning: false,
    draft: '',
    hasPreview: true,
    candidateCount: 2,
    menuOpenOrUnknown: false,
    hasTriggerMenuDom: false,
    imeState: { composing: false, lastCompositionEndAt: 0 },
    editorEl: { hasAttribute: () => false },
    platform: 'windows',
    now: 1000,
    event: baseEvent,
    ...overrides,
  })

  // Baseline valid Tab accepts.
  assert.deepEqual(evaluateOverlayKeydown(makeInput()), { kind: 'action', action: 'accept' })

  // 5-layer IME guard: each layer independently yields.
  assert.equal(
    isImeComposing({ composing: false, lastCompositionEndAt: 0 }, baseEvent, { hasAttribute: name => name === 'data-composer-composing' }, 1000),
    true,
  )
  assert.deepEqual(
    evaluateOverlayKeydown(makeInput({ editorEl: { hasAttribute: name => name === 'data-composer-composing' } })),
    { kind: 'yield' },
  )
  assert.deepEqual(
    evaluateOverlayKeydown(makeInput({ imeState: { composing: true, lastCompositionEndAt: 0 } })),
    { kind: 'yield' },
  )
  assert.deepEqual(
    evaluateOverlayKeydown(makeInput({ event: { ...baseEvent, isComposing: true } })),
    { kind: 'yield' },
  )
  assert.deepEqual(
    evaluateOverlayKeydown(makeInput({ event: { ...baseEvent, keyCode: 229 } })),
    { kind: 'yield' },
  )
  assert.deepEqual(
    evaluateOverlayKeydown(makeInput({ event: { ...baseEvent, key: 'Process' } })),
    { kind: 'yield' },
  )
  // Post-compositionend 50ms window yields at 49ms and unlocks at 50ms.
  assert.deepEqual(
    evaluateOverlayKeydown(makeInput({ imeState: { composing: false, lastCompositionEndAt: 1000 }, now: 1000 + IME_POST_COMPOSITION_GUARD_MS - 1 })),
    { kind: 'yield' },
  )
  assert.deepEqual(
    evaluateOverlayKeydown(makeInput({ imeState: { composing: false, lastCompositionEndAt: 1000 }, now: 1000 + IME_POST_COMPOSITION_GUARD_MS })),
    { kind: 'action', action: 'accept' },
  )

  // Trigger menu open/unknown, DOM menu signal, claim, non-plain, unfocused, disabled all yield.
  assert.deepEqual(evaluateOverlayKeydown(makeInput({ menuOpenOrUnknown: true })), { kind: 'yield' })
  assert.deepEqual(evaluateOverlayKeydown(makeInput({ hasTriggerMenuDom: true })), { kind: 'yield' })
  assert.deepEqual(evaluateOverlayKeydown(makeInput({ hasClaim: true })), { kind: 'yield' })
  assert.deepEqual(evaluateOverlayKeydown(makeInput({ phase: 'sending' })), { kind: 'yield' })
  assert.deepEqual(evaluateOverlayKeydown(makeInput({ isFocused: false })), { kind: 'yield' })
  assert.deepEqual(evaluateOverlayKeydown(makeInput({ enabled: false })), { kind: 'yield' })

  // Running session yields Escape unconditionally and disables manual trigger.
  assert.deepEqual(
    evaluateOverlayKeydown(makeInput({ sessionRunning: true, event: { ...baseEvent, key: 'Escape' } })),
    { kind: 'yield' },
  )
  assert.deepEqual(
    evaluateOverlayKeydown(makeInput({
      sessionRunning: true,
      hasPreview: false,
      event: { ...baseEvent, key: 'Enter', ctrlKey: true, altKey: true },
    })),
    { kind: 'yield' },
  )

  // Send-key & AltGraph redlines NEVER intercept even with active preview.
  for (const sendEv of [
    { ...baseEvent, key: 'Enter' },
    { ...baseEvent, key: 'Enter', shiftKey: true },
    { ...baseEvent, key: 'Enter', ctrlKey: true },
    { ...baseEvent, key: 'Enter', metaKey: true },
    { ...baseEvent, key: 'Enter', ctrlKey: true, altKey: true, getModifierState: k => k === 'AltGraph' },
  ]) {
    assert.deepEqual(evaluateOverlayKeydown(makeInput({ event: sendEv })), { kind: 'yield' })
  }

  // Empty preview yields Tab, Escape, Alt+ArrowDown/Up completely; Ctrl+Alt+Enter triggers manual.
  assert.deepEqual(evaluateOverlayKeydown(makeInput({ hasPreview: false, event: { ...baseEvent, key: 'Tab' } })), { kind: 'yield' })
  assert.deepEqual(evaluateOverlayKeydown(makeInput({ hasPreview: false, event: { ...baseEvent, key: 'Escape' } })), { kind: 'yield' })
  assert.deepEqual(evaluateOverlayKeydown(makeInput({ hasPreview: false, event: { ...baseEvent, key: 'ArrowDown', altKey: true } })), { kind: 'yield' })
  assert.deepEqual(
    evaluateOverlayKeydown(makeInput({ hasPreview: false, event: { ...baseEvent, key: 'Enter', ctrlKey: true, altKey: true } })),
    { kind: 'action', action: 'manual' },
  )

  // Single candidate yields Alt+ArrowDown/Up, multi-candidate cycles.
  assert.deepEqual(
    evaluateOverlayKeydown(makeInput({ candidateCount: 1, event: { ...baseEvent, key: 'ArrowDown', altKey: true } })),
    { kind: 'yield' },
  )
  assert.deepEqual(
    evaluateOverlayKeydown(makeInput({ candidateCount: 2, event: { ...baseEvent, key: 'ArrowDown', altKey: true } })),
    { kind: 'action', action: 'next' },
  )
  assert.deepEqual(
    evaluateOverlayKeydown(makeInput({ candidateCount: 2, event: { ...baseEvent, key: 'ArrowUp', altKey: true } })),
    { kind: 'action', action: 'previous' },
  )
})

function connectHostFetch(f, observer) {
  return async (path, init) => {
    observer?.(path, init)
    const route = f.routes.get(path)
    assert.ok(route, `missing host route ${path}`)
    const merged = new Headers(headers)
    if (init.headers) {
      for (const [k, v] of new Headers(init.headers)) merged.set(k, v)
    }
    return route.fetch(new Request('http://dsh.internal' + path, {
      method: init.method ?? 'POST',
      headers: merged,
      body: init.body,
      signal: init.signal,
    }))
  }
}

test('OverlayController integrated with real Host: auto edge, Tab insertText-only (zero auto-send), manual latest_completed, blur/drift invalidation, route-notice dedupe', async t => {
  const f = await fixture(t, { enabled: false })
  const calls = []
  const api = createClientApi(connectHostFetch(f, (path, init) => {
    calls.push({ path, body: JSON.parse(String(init.body)) })
  }))
  const store = new NextCueClientStore(api)
  t.after(() => store.dispose())

  // Initial settings are disabled by default -> zero external model calls.
  await store.refreshSettings(true)
  assert.equal(store.getSnapshot().settings.config.line.enabled, false)

  // Enable via serialized one-click onboarding (privacy -> fresh policyRev -> line.enabled = true).
  const onboarding = await store.enableAndAuthorizeProvider(provider)
  assert.equal(onboarding.ok, true)
  assert.equal(onboarding.enabledLine, true)
  assert.equal(store.getSnapshot().settings.config.line.enabled, true)
  assert.deepEqual(store.getSnapshot().settings.config.privacy.authorizedProviders, [provider])

  const inserted = []
  let forbiddenCalled = false
  const editorToken = { id: 'editor-1' }
  const envState = {
    sessionId: f.session.id,
    running: false,
    draft: '',
    draftRev: 3,
    phase: 'plain',
    hasClaim: false,
    focused: true,
    collapsed: true,
    editor: editorToken,
    span: { start: 0, end: 0, draftRev: 3 },
  }
  const inputActions = {
    captureInsertion: () => ({ ...envState.span }),
    insertText(text, span) {
      inserted.push({ text, span })
      return true
    },
    // Poison traps to prove neither setDraft nor submit is ever invoked.
    setDraft() { forbiddenCalled = true },
    submit() { forbiddenCalled = true },
  }

  const controller = new NextMessageOverlayController(api, store, () => ({
    sessionId: envState.sessionId,
    running: envState.running,
    draft: envState.draft,
    draftRev: envState.draftRev,
    phase: envState.phase,
    hasClaim: envState.hasClaim,
    isEditorEditable: () => true,
    isEditorFocused: () => envState.focused,
    isSelectionCollapsedInEditor: () => envState.collapsed,
    isSameEditor: captured => captured === envState.editor,
    getEditorIdentity: () => envState.editor,
    isImeActive: () => false,
    isMenuOpenOrUnknown: () => false,
    inputActions,
  }), 'view-integration')
  t.after(() => controller.dispose())

  // Initial idle mount MUST NOT auto-trigger.
  f.start(1)
  f.end(1)
  controller.handleRunningChange(false)
  await new Promise(r => setTimeout(r, 15))
  assert.equal(controller.getSnapshot().prediction.state, 'Idle')
  assert.equal(f.state.calls.length, 0)

  // Manual trigger from already-idle mount uses phase='latest_completed' and trigger='manual'.
  await controller.triggerManual()
  assert.equal(controller.getSnapshot().prediction.state, 'Ready')
  const turnCalls = calls.filter(c => c.path === PATHS.turn)
  assert.equal(turnCalls.at(-1).body.phase, 'latest_completed')
  const predictCalls = calls.filter(c => c.path === PATHS.predict)
  assert.equal(predictCalls.at(-1).body.trigger, 'manual')
  assert.equal('phase' in predictCalls.at(-1).body, false)

  // Tab acceptance calls ONLY insertText(text, originalSpan), zero auto-send!
  const accepted = controller.acceptFull()
  assert.equal(accepted, true)
  assert.equal(forbiddenCalled, false)
  assert.deepEqual(inserted, [{ text: '先解释一下原因。', span: { start: 0, end: 0, draftRev: 3 } }])
  assert.equal(controller.getSnapshot().prediction.state, 'Idle')

  // Live running: true -> false edge auto-triggers once with phase='running' -> trigger='completed'.
  f.start(2)
  envState.running = true
  controller.handleRunningChange(true)
  await new Promise(r => setTimeout(r, 25))
  f.end(2)
  envState.running = false
  controller.handleRunningChange(false)
  await new Promise(r => setTimeout(r, 40))

  assert.equal(controller.getSnapshot().prediction.state, 'Ready')
  assert.equal(calls.filter(c => c.path === PATHS.predict).at(-1).body.trigger, 'completed')

  // If draftRev or span drifts before Tab, acceptFull refuses and NEVER inserts.
  envState.span = { start: 1, end: 1, draftRev: 3 }
  assert.equal(controller.acceptFull(), false)
  assert.equal(inserted.length, 1)
  assert.equal(controller.getSnapshot().prediction.state, 'Idle')

  // Blur during streaming immediately aborts fetch and clears preview.
  envState.span = { start: 0, end: 0, draftRev: 3 }
  const firstArrived = Promise.withResolvers()
  f.state.stream = async function *() {
    yield suggestion
    await forever
  }
  const unsub = controller.subscribe(() => {
    if (controller.getSnapshot().prediction.state === 'Streaming') firstArrived.resolve()
  })
  const pendingManual = controller.triggerManual()
  await firstArrived.promise
  unsub()
  const upstreamSignal = f.state.calls.at(-1).signal
  assert.equal(upstreamSignal.aborted, false)
  controller.handleBlur()
  await pendingManual
  assert.equal(controller.getSnapshot().prediction.state, 'Idle')
  assert.equal(upstreamSignal.aborted, true)

  // Route-scoped failure notice shown at most once per (sessionId, code, route.provider, route.model).
  f.state.stream = async function *() { yield suggestion; yield stop }
  await store.writeSection('privacy', { ...store.getSnapshot().settings.config.privacy, authorizedProviders: [] })
  await controller.triggerManual()
  assert.deepEqual(controller.getSnapshot().statusNotice, { code: 'provider_unauthorized', route: mainModel })
  controller.dismissStatusNotice()
  assert.equal(controller.getSnapshot().statusNotice, null)
  // Second occurrence for same (sessionId, code, provider, model) is suppressed.
  await controller.triggerManual()
  assert.equal(controller.getSnapshot().statusNotice, null)

  // Reasoning unconfirmed surfaces notice once and is cleared after same-provider fallback approval.
  await store.writeSection('privacy', { ...store.getSnapshot().settings.config.privacy, authorizedProviders: [provider] })
  const origInfo = f.state.info
  f.state.info = (p, id) => id === mainModel.model
    ? { provider: p, id, reasoning: { efforts: [{ id: 'high' }] } }
    : origInfo(p, id)
  await controller.triggerManual()
  assert.deepEqual(controller.getSnapshot().statusNotice, { code: 'reasoning_unconfirmed', route: mainModel })
  controller.dismissStatusNotice()
  await controller.triggerManual()
  assert.equal(controller.getSnapshot().statusNotice, null)

  // Approving a same-provider fallback clears notice dedupe and allows prediction via mapped non-reasoning model.
  const fbRes = await store.writeSection('privacy', {
    ...store.getSnapshot().settings.config.privacy,
    approvedFallbacks: [{ provider, fromModel: mainModel.model, toModel: 'lite' }],
  })
  assert.equal(fbRes.ok, true)
  await controller.triggerManual()
  assert.equal(controller.getSnapshot().prediction.state, 'Ready')
  assert.equal(f.state.calls.at(-1).model, 'lite')
  assert.equal(f.state.calls.at(-1).reasoningEffort, 'off')

  // Late /turn(running) arriving AFTER falling edge is discarded (zero auto /predict).
  f.state.info = origInfo
  controller.invalidate('Idle', true)
  const turnGate = Promise.withResolvers()
  const baseFetch = connectHostFetch(f)
  let latePredictCount = 0
  const lateApi = createClientApi(async (path, init) => {
    if (path === PATHS.turn && JSON.parse(String(init.body)).phase === 'running') {
      await turnGate.promise
    }
    if (path === PATHS.predict) latePredictCount += 1
    return baseFetch(path, init)
  })
  const lateCtrl = new NextMessageOverlayController(lateApi, store, () => ({
    sessionId: envState.sessionId,
    running: envState.running,
    draft: envState.draft,
    draftRev: envState.draftRev,
    phase: envState.phase,
    hasClaim: envState.hasClaim,
    isEditorEditable: () => true,
    isEditorFocused: () => envState.focused,
    isSelectionCollapsedInEditor: () => envState.collapsed,
    isSameEditor: captured => captured === envState.editor,
    getEditorIdentity: () => envState.editor,
    isImeActive: () => false,
    isMenuOpenOrUnknown: () => false,
    inputActions,
  }), 'view-late-anchor')
  t.after(() => lateCtrl.dispose())
  f.start(3)
  envState.running = true
  lateCtrl.handleRunningChange(true)
  f.end(3)
  envState.running = false
  lateCtrl.handleRunningChange(false)
  turnGate.resolve()
  await new Promise(r => setTimeout(r, 30))
  assert.equal(latePredictCount, 0)
  assert.equal(lateCtrl.getSnapshot().prediction.state, 'Idle')
})

test('Settings store enforces serial onboarding, handles canEditLine:false, stale refresh, and Loader reload recovery', async t => {
  // 1. canEditLine: false persists privacy grant while keeping line read-only.
  const fReadOnly = await fixture(t, { editable: false, enabled: false })
  const storeRO = new NextCueClientStore(createClientApi(connectHostFetch(fReadOnly)))
  t.after(() => storeRO.dispose())
  const resRO = await storeRO.enableAndAuthorizeProvider(provider)
  assert.equal(resRO.ok, true)
  assert.equal(resRO.enabledLine, false)
  assert.equal(storeRO.getSnapshot().settings.canEditLine, false)
  assert.deepEqual(storeRO.getSnapshot().settings.config.privacy.authorizedProviders, [provider])

  // 2. Concurrent external change -> 409 stale triggers refresh without blind overwrite.
  const fStale = await fixture(t, { enabled: true })
  const storeStale = new NextCueClientStore(createClientApi(connectHostFetch(fStale)))
  t.after(() => storeStale.dispose())
  await storeStale.refreshSettings(true)
  const oldRev = storeStale.getSnapshot().settings.policyRev
  // External writer mutates settings and rotates policyRev.
  await fStale.authorize()
  const staleRes = await storeStale.writeSection('line', {
    ...DEFAULT_CONFIG.line,
    enabled: false,
  }, oldRev)
  assert.equal(staleRes.ok, false)
  assert.equal(staleRes.stale, true)
  assert.notEqual(storeStale.getSnapshot().settings.policyRev, oldRev)
  assert.equal(storeStale.getSnapshot().settings.config.line.enabled, true)

  // 3. Loader remount triggered by configEditor.edit returns 409 stale even though line write succeeded -> store re-reads and recovers cleanly.
  const fReload = await fixture(t, { enabled: false })
  const storeReload = new NextCueClientStore(createClientApi(connectHostFetch(fReload)))
  t.after(() => storeReload.dispose())
  const origEdit = fReload.editor.edit
  fReload.editor.edit = async (...args) => {
    await origEdit(...args)
    await fReload.dispose()
    fReload.mount()
  }
  const reloadRes = await storeReload.enableAndAuthorizeProvider(provider)
  assert.equal(reloadRes.ok, true)
  assert.equal(reloadRes.enabledLine, true)
  assert.equal(storeReload.getSnapshot().settings.config.line.enabled, true)
})

test('built dist/client.js mounts locale, settings.section, and overlay slots and disposes with zero residuals', async () => {
  const script = await readFile(new URL(import.meta.resolve('dsh-nextcue/client')), 'utf8')
  const registeredModules = []
  runInNewContext(script, { window: { __ModuleLoader__: { load: item => registeredModules.push(item) } } })
  assert.equal(registeredModules.length, 1)

  const requiredIds = []
  const plugin = registeredModules[0].factory(id => {
    requiredIds.push(id)
    return {}
  })
  assert.deepEqual(requiredIds, ['react'])

  const effects = []
  const localeRegs = []
  const slotRegs = []
  const mockCtx = {
    effect(setup) {
      effects.push(setup())
    },
    inject(_services, cb) {
      cb(mockCtx)
    },
    locale: {
      register(ns, dicts) {
        localeRegs.push({ ns, locales: Object.keys(dicts).sort() })
        return () => { localeRegs.pop() }
      },
      bind: () => key => key,
    },
    slots: {
      inject(_name, cb) {
        const dispose = cb()
        effects.push(dispose)
        return dispose
      },
      register(options, component) {
        slotRegs.push({ name: options.name, id: options.id, component })
        return () => {
          const idx = slotRegs.findIndex(s => s.id === options.id)
          if (idx >= 0) slotRegs.splice(idx, 1)
        }
      },
    },
    sessions: { scope: () => ({}) },
    inputTriggers: { sessionOf: () => ({ menu: { getSnapshot: () => ({ open: false, hit: null, groups: [] }), subscribe: () => () => {} } }) },
  }

  plugin.apply(mockCtx)
  assert.deepEqual(localeRegs, [{ ns: 'dsh-nextcue', locales: ['en', 'zh'] }])
  assert.deepEqual(
    slotRegs.map(s => `${s.name}:${s.id}`).sort(),
    ['conversation.input.overlay:nextcue-overlay', 'settings.section:nextcue'],
  )

  while (effects.length) effects.pop()()
  assert.equal(localeRegs.length, 0)
  assert.equal(slotRegs.length, 0)
})
