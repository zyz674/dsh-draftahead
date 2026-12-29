import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import {
  buildDraftContinuationPredictPayload,
  buildNextMessagePredictPayload,
  createClientApi,
} from '../../src/client/api.ts'
import {
  evaluatePluginConflicts,
  OVERLAY_SLOT_NAME,
  PluginConflictMonitor,
  readPluginInventoryReadOnly,
} from '../../src/client/conflicts.ts'
import {
  isCaretCollapsedAtEditorEnd,
  measureDraftGhostGeometry,
} from '../../src/client/geometry.ts'
import { isApiFailure, isPredictionFrame } from '../../src/client/guards.ts'
import {
  buildShortcutFromKeyEvent,
  evaluateOverlayKeydown,
  IME_POST_COMPOSITION_GUARD_MS,
  isImeComposing,
  validateShortcutBinding,
} from '../../src/client/keymap.ts'
import { consumePredictionStream } from '../../src/client/ndjson.ts'
import {
  NextMessageOverlayController,
  normalizeDraftForComparison,
} from '../../src/client/overlay-controller.ts'
import { NextCueClientStore } from '../../src/client/store.ts'
import { DEFAULT_CONFIG, DEFAULT_SHORTCUTS, PATHS } from '../../src/shared/constants.ts'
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
  const slotSubs = []
  const mockCtx = {
    effect(setup) {
      effects.push(setup())
    },
    inject(_services, cb) {
      cb(mockCtx)
    },
    get(serviceName) {
      if (serviceName === 'remote') return { pluginInventory: { list: async () => ({ ok: true, value: { entries: [] } }) } }
      return undefined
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
      entriesOfSlot: () => [],
      subscribe(slotName, fn) {
        slotSubs.push({ slotName, fn })
        return () => {
          const idx = slotSubs.findIndex(s => s.fn === fn)
          if (idx >= 0) slotSubs.splice(idx, 1)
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
  assert.equal(slotSubs.length, 1)
  assert.equal(slotSubs[0].slotName, OVERLAY_SLOT_NAME)

  while (effects.length) effects.pop()()
  assert.equal(localeRegs.length, 0)
  assert.equal(slotRegs.length, 0)
  assert.equal(slotSubs.length, 0)
})

test('Phase 2 draft continuation: 800ms debounce, >=3 grapheme threshold, whitespace-only ignore, raw trailing spaces, manual bypass, reference-chip yield, and latest_completed abort on blur', async t => {
  const f = await fixture(t, { enabled: true })
  await f.enableDraft({ nextMessage: true })

  const calls = []
  let holdNextTurn = null
  const baseFetch = connectHostFetch(f)
  const api = createClientApi(async (path, init) => {
    calls.push({ path, body: JSON.parse(String(init.body)), signal: init.signal })
    if (holdNextTurn && path === PATHS.turn) {
      const gate = holdNextTurn
      holdNextTurn = null
      await gate.promise
    }
    return baseFetch(path, init)
  })
  const store = new NextCueClientStore(api)
  t.after(() => store.dispose())
  await store.refreshSettings(true)

  const editorToken = { id: 'editor-draft' }
  const envState = {
    sessionId: f.session.id,
    running: false,
    draft: '',
    draftRev: 1,
    phase: 'plain',
    hasClaim: false,
    occurrencesCount: 0,
    focused: true,
    collapsed: true,
    atEnd: true,
    editor: editorToken,
    span: { start: 0, end: 0, draftRev: 1 },
  }

  const controller = new NextMessageOverlayController(api, store, () => ({
    sessionId: envState.sessionId,
    running: envState.running,
    draft: envState.draft,
    draftRev: envState.draftRev,
    phase: envState.phase,
    hasClaim: envState.hasClaim,
    occurrencesCount: envState.occurrencesCount,
    isEditorEditable: () => true,
    isEditorFocused: () => envState.focused,
    isSelectionCollapsedInEditor: () => envState.collapsed,
    isSelectionAtEditorEnd: () => envState.atEnd,
    isSameEditor: captured => captured === envState.editor,
    getEditorIdentity: () => envState.editor,
    isImeActive: () => false,
    isMenuOpenOrUnknown: () => false,
    inputActions: {
      captureInsertion: () => ({ ...envState.span }),
      insertText: () => true,
    },
  }), 'view-draft')
  t.after(() => controller.dispose())

  // Payload builder preserves trailing space and never leaks TurnAnchor.phase.
  const draftPayload = buildDraftContinuationPredictPayload(baseKey, 'pause', 'check the ')
  assert.equal('phase' in draftPayload, false)
  assert.equal(draftPayload.mode, 'draft_continuation')
  assert.equal(draftPayload.draft, 'check the ')
  assert.equal(normalizeDraftForComparison('  帮我检查   '), '帮我检查')
  assert.equal(normalizeDraftForComparison('帮我检查\n'), '帮我检查')

  // Verify triggerManual(latest_completed) aborts its /turn controller immediately on blur.
  f.start(1)
  f.end(1)
  const turnGate = Promise.withResolvers()
  holdNextTurn = turnGate
  const manualPending = controller.triggerManual()
  await new Promise(r => setTimeout(r, 10))
  const turnCall = calls.findLast(c => c.path === PATHS.turn && c.body.phase === 'latest_completed')
  assert.ok(turnCall)
  assert.equal(turnCall.signal.aborted, false)
  controller.handleBlur()
  assert.equal(turnCall.signal.aborted, true)
  turnGate.resolve()
  await manualPending

  // Enable mocked timers for deterministic 800ms debounce checks.
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const flushAsync = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve()
  }

  // < 3 effective graphemes (including whitespace & combining mark) MUST NOT debounce.
  envState.draft = '  帮我  '
  envState.draftRev = 2
  envState.span = { start: 6, end: 6, draftRev: 2 }
  controller.handleDraftOrPhaseChange()
  assert.equal(controller.getSnapshot().prediction.state, 'Idle')
  t.mock.timers.tick(900)
  await flushAsync()
  assert.equal(f.state.calls.length, 0)

  // >= 3 effective graphemes triggers 800ms debounce and sends RAW draft with trailing space intact.
  f.state.stream = async function *() {
    yield delta('{"c":" login flow "}\n')
    yield stop
  }
  envState.draft = 'check the '
  envState.draftRev = 3
  envState.span = { start: 10, end: 10, draftRev: 3 }
  controller.handleDraftOrPhaseChange()
  assert.equal(controller.getSnapshot().prediction.state, 'Debouncing')
  t.mock.timers.tick(799)
  await flushAsync()
  assert.equal(f.state.calls.length, 0)

  t.mock.timers.tick(1)
  await new Promise((resolve, reject) => {
    const check = () => {
      if (controller.getSnapshot().prediction.state === 'Ready') {
        unsubReady()
        resolve()
      }
    }
    const unsubReady = controller.subscribe(check)
    check()
    setImmediate(() => {
      check()
      if (controller.getSnapshot().prediction.state !== 'Ready') {
        setImmediate(() => {
          check()
          if (controller.getSnapshot().prediction.state !== 'Ready') {
            unsubReady()
            reject(new Error(`expected Ready, got ${controller.getSnapshot().prediction.state}`))
          }
        })
      }
    })
  })
  assert.equal(controller.getSnapshot().prediction.state, 'Ready')
  const draftPredictCall = calls.findLast(c => c.path === PATHS.predict)
  assert.equal(draftPredictCall.body.mode, 'draft_continuation')
  assert.equal(draftPredictCall.body.trigger, 'pause')
  assert.equal(draftPredictCall.body.draft, 'check the ')
  assert.equal('phase' in draftPredictCall.body, false)
  // Host trims the overlapping space shared with 'check the ', while Client preserves remaining boundary spaces verbatim.
  assert.equal(controller.getSnapshot().prediction.preview.candidates[0].text, 'login flow ')

  // Pure whitespace change invalidates old preview and does NOT schedule a new debounce!
  const callsBeforeWs = f.state.calls.length
  envState.draft = 'check the   \n'
  envState.draftRev = 4
  envState.span = { start: 13, end: 13, draftRev: 4 }
  controller.handleDraftOrPhaseChange()
  assert.equal(controller.getSnapshot().prediction.state, 'Idle')
  t.mock.timers.tick(1000)
  await flushAsync()
  assert.equal(f.state.calls.length, callsBeforeWs)

  // Inline @ reference chip (occurrencesCount > 0) safely yields: no debounce and no manual request!
  envState.draft = '帮我检查这个文件'
  envState.draftRev = 5
  envState.occurrencesCount = 1
  envState.span = { start: 8, end: 8, draftRev: 5 }
  controller.handleDraftOrPhaseChange()
  assert.equal(controller.getSnapshot().prediction.state, 'Idle')
  t.mock.timers.tick(1000)
  await flushAsync()
  await controller.triggerManual()
  assert.equal(f.state.calls.length, callsBeforeWs)

  // Manual trigger on 1-grapheme draft bypasses debounce & 3-grapheme threshold when occurrencesCount === 0.
  f.state.stream = async function *() {
    yield delta('{"c":" 看日志 "}\n')
    yield stop
  }
  envState.occurrencesCount = 0
  envState.draft = '查'
  envState.draftRev = 6
  envState.span = { start: 1, end: 1, draftRev: 6 }
  controller.handleDraftOrPhaseChange()
  assert.equal(controller.getSnapshot().prediction.state, 'Idle')
  await controller.triggerManual()
  assert.equal(controller.getSnapshot().prediction.state, 'Ready')
  assert.equal(calls.findLast(c => c.path === PATHS.predict).body.trigger, 'manual')
  assert.equal(calls.findLast(c => c.path === PATHS.predict).body.draft, '查')
  // Both leading and trailing spaces in non-overlapping candidate are preserved verbatim.
  assert.equal(controller.getSnapshot().prediction.preview.candidates[0].text, ' 看日志 ')

  // Revoking privacy.permissions.draft blocks both auto and manual draft continuation silently.
  const callsBeforeRevoke = f.state.calls.length
  await store.writeSection('privacy', {
    ...store.getSnapshot().settings.config.privacy,
    permissions: { ...store.getSnapshot().settings.config.privacy.permissions, draft: false },
  })
  envState.draft = '帮我检查这段代码'
  envState.draftRev = 7
  envState.span = { start: 8, end: 8, draftRev: 7 }
  controller.handleDraftOrPhaseChange()
  assert.equal(controller.getSnapshot().prediction.state, 'Idle')
  t.mock.timers.tick(1000)
  await flushAsync()
  await controller.triggerManual()
  assert.equal(f.state.calls.length, callsBeforeRevoke)
})

test('Mode B 3-tier read-only caret measurement, surrogate pairs, empty lines, end-of-editor guard, and Safe Hide thresholds', () => {
  function makeStyle(overrides = {}) {
    return {
      paddingTop: '8px',
      paddingLeft: '12px',
      paddingRight: '12px',
      fontFamily: 'Inter, sans-serif',
      fontSize: '14px',
      fontWeight: '400',
      lineHeight: '22px',
      letterSpacing: '0px',
      wordSpacing: '0px',
      tabSize: '4',
      direction: 'ltr',
      textAlign: 'start',
      ...overrides,
    }
  }

  function makeMockDom({
    text = '你好🚀',
    anchorOffset = text.length,
    anchorIsBlock = false,
    extraBlockAfter = false,
    trailingBrs = 0,
    tier1Rects = [],
    tier2Rects = [{ left: 150, right: 168, top: 120, bottom: 140, width: 18, height: 20 }],
    blockRect = { left: 112, right: 488, top: 120, bottom: 142, width: 376, height: 22 },
    scrollRect = { left: 100, right: 500, top: 100, bottom: 260, width: 400, height: 160 },
    editorRect = { left: 100, right: 500, top: 112, bottom: 180, width: 400, height: 68 },
    overlayRect = { left: 100, right: 500, top: 100, bottom: 100, width: 400, height: 0 },
    styleOverrides = {},
  } = {}) {
    const measuredRanges = []
    const textNode = {
      nodeType: 3,
      nodeName: '#text',
      data: text,
      parentNode: null,
      nextSibling: null,
      childNodes: [],
    }
    const brNodes = Array.from({ length: trailingBrs }, () => ({
      nodeType: 1,
      tagName: 'BR',
      nodeName: 'BR',
      isConnected: true,
      clientWidth: 0,
      clientHeight: 22,
      ownerDocument: null,
      parentNode: null,
      nextSibling: null,
      childNodes: [],
      contains: () => false,
      getBoundingClientRect: () => ({ left: 112, right: 112, top: 142, bottom: 164, width: 0, height: 22 }),
    }))
    const pChildren = anchorIsBlock ? brNodes : [textNode, ...brNodes]
    const pEl = {
      nodeType: 1,
      tagName: 'P',
      nodeName: 'P',
      isConnected: true,
      clientWidth: 376,
      clientHeight: 22,
      ownerDocument: null,
      parentNode: null,
      nextSibling: null,
      childNodes: pChildren,
      contains: n => n === pEl || pChildren.includes(n),
      getBoundingClientRect: () => blockRect,
    }
    pChildren.forEach((child, i) => {
      child.parentNode = pEl
      child.nextSibling = pChildren[i + 1] ?? null
    })

    const editorChildren = [pEl]
    if (extraBlockAfter) {
      const p2 = {
        nodeType: 1,
        tagName: 'P',
        nodeName: 'P',
        isConnected: true,
        clientWidth: 376,
        clientHeight: 22,
        ownerDocument: null,
        parentNode: null,
        nextSibling: null,
        childNodes: [],
        contains: n => n === p2,
        getBoundingClientRect: () => ({ left: 112, right: 488, top: 142, bottom: 164, width: 376, height: 22 }),
      }
      pEl.nextSibling = p2
      editorChildren.push(p2)
    }

    const selection = {
      isCollapsed: true,
      anchorNode: anchorIsBlock ? pEl : textNode,
      anchorOffset,
    }
    const win = {
      getSelection: () => selection,
      getComputedStyle: el => makeStyle(el === pEl ? { paddingTop: '0px', paddingLeft: '0px', paddingRight: '0px', ...styleOverrides } : styleOverrides),
    }
    const doc = {
      defaultView: win,
      createRange() {
        let startNode = null
        let startOff = 0
        let endNode = null
        let endOff = 0
        let collapsed = false
        return {
          setStart(n, o) { startNode = n; startOff = o },
          setEnd(n, o) { endNode = n; endOff = o; collapsed = false },
          collapse() { collapsed = true; endNode = startNode; endOff = startOff },
          getClientRects() {
            measuredRanges.push({ startNode, startOff, endNode, endOff, collapsed })
            return collapsed ? tier1Rects : tier2Rects
          },
          toString() {
            if (!anchorIsBlock && startNode === textNode && startOff < text.length) {
              return text.slice(startOff)
            }
            return ''
          },
        }
      },
    }

    const editorEl = {
      nodeType: 1,
      tagName: 'DIV',
      nodeName: 'DIV',
      isConnected: true,
      clientWidth: 400,
      clientHeight: 68,
      ownerDocument: doc,
      parentNode: null,
      nextSibling: null,
      childNodes: editorChildren,
      contains: n => n === editorEl || editorChildren.some(c => c.contains(n)),
      getBoundingClientRect: () => editorRect,
    }
    pEl.ownerDocument = doc
    pEl.parentNode = editorEl
    if (editorChildren[1]) {
      editorChildren[1].ownerDocument = doc
      editorChildren[1].parentNode = editorEl
    }

    const scrollEl = {
      nodeType: 1,
      tagName: 'DIV',
      isConnected: true,
      clientWidth: 400,
      clientHeight: 160,
      ownerDocument: doc,
      parentNode: null,
      nextSibling: null,
      childNodes: [editorEl],
      contains: n => n === scrollEl || editorEl.contains(n),
      getBoundingClientRect: () => scrollRect,
    }
    const overlayEl = {
      nodeType: 1,
      tagName: 'DIV',
      isConnected: true,
      clientWidth: 400,
      clientHeight: 0,
      ownerDocument: doc,
      parentNode: null,
      nextSibling: null,
      childNodes: [],
      contains: () => false,
      getBoundingClientRect: () => overlayRect,
    }
    return { overlayEl, editorEl, scrollEl, selection, measuredRanges }
  }

  // Tier 1: direct collapsedRange rect.
  const t1 = makeMockDom({
    tier1Rects: [{ left: 212, right: 212, top: 120, bottom: 142, width: 0, height: 22 }],
  })
  const g1 = measureDraftGhostGeometry(t1.overlayEl, t1.editorEl, t1.scrollEl)
  assert.ok(g1)
  assert.equal(g1.mode, 'draft')
  assert.equal(g1.textIndent, 100) // caretX(212) - contentLeft(112)
  assert.equal(g1.textWidth, 376)
  // Whole-line maxHeight avoids slicing half-glyphs into bottom padding on single-line composers.
  const singleLine = makeMockDom({
    tier1Rects: [{ left: 212, right: 212, top: 106, bottom: 128, width: 0, height: 22 }],
    scrollRect: { left: 100, right: 500, top: 100, bottom: 136, width: 400, height: 36 },
    editorRect: { left: 100, right: 500, top: 100, bottom: 136, width: 400, height: 36 },
    styleOverrides: { paddingBottom: '6px' },
  })
  const gSingle = measureDraftGhostGeometry(singleLine.overlayEl, singleLine.editorEl, singleLine.scrollEl)
  assert.ok(gSingle)
  assert.equal(gSingle.textMaxHeight, 22)

  // Tier 2: empty collapsedRange falls back to surrogate-pair-safe last code point ('🚀' = 2 UTF-16 units!).
  const t2 = makeMockDom({ text: '你好🚀', tier1Rects: [] })
  const g2 = measureDraftGhostGeometry(t2.overlayEl, t2.editorEl, t2.scrollEl)
  assert.ok(g2)
  const charMeasurement = t2.measuredRanges.find(r => !r.collapsed)
  assert.equal(charMeasurement.startOff, 2) // UTF-16 start of '🚀'
  assert.equal(charMeasurement.endOff, 4)
  assert.equal(g2.textIndent, 56) // rect.right(168) - contentLeft(112)

  // Tier 3: empty paragraph <p><br></p> after Shift+Enter falls back to block/BR origin.
  const t3 = makeMockDom({ anchorIsBlock: true, anchorOffset: 0, trailingBrs: 1, tier1Rects: [] })
  const g3 = measureDraftGhostGeometry(t3.overlayEl, t3.editorEl, t3.scrollEl)
  assert.ok(g3)
  assert.equal(g3.textIndent, 0)
  assert.equal(g3.textTop, 42) // brRect.top(142) - scrollRect.top(100)

  // Non-end caret rejection: mid-text, extra trailing block, and double trailing <br><br>.
  const mid = makeMockDom({ text: 'hello', anchorOffset: 2 })
  assert.equal(isCaretCollapsedAtEditorEnd(mid.editorEl, mid.selection), false)
  assert.equal(measureDraftGhostGeometry(mid.overlayEl, mid.editorEl, mid.scrollEl), null)

  const extraP = makeMockDom({ extraBlockAfter: true })
  assert.equal(isCaretCollapsedAtEditorEnd(extraP.editorEl, extraP.selection), false)

  const doubleBr = makeMockDom({ trailingBrs: 2 })
  assert.equal(isCaretCollapsedAtEditorEnd(doubleBr.editorEl, doubleBr.selection), false)

  // Safe Hide thresholds: out of scroll viewport, invalid height, caret left of contentLeft.
  const scrolledAbove = makeMockDom({
    tier1Rects: [{ left: 150, right: 150, top: 90, bottom: 112, width: 0, height: 22 }], // < scrollRect.top(100) - 2
  })
  assert.equal(measureDraftGhostGeometry(scrolledAbove.overlayEl, scrolledAbove.editorEl, scrolledAbove.scrollEl), null)

  const scrolledBelow = makeMockDom({
    tier1Rects: [{ left: 150, right: 150, top: 245, bottom: 267, width: 0, height: 22 }], // bottom > 260 + 2
  })
  assert.equal(measureDraftGhostGeometry(scrolledBelow.overlayEl, scrolledBelow.editorEl, scrolledBelow.scrollEl), null)

  const hugeCaret = makeMockDom({
    tier1Rects: [{ left: 150, right: 150, top: 120, bottom: 180, width: 0, height: 60 }], // > 2.5 * 22
  })
  assert.equal(measureDraftGhostGeometry(hugeCaret.overlayEl, hugeCaret.editorEl, hugeCaret.scrollEl), null)

  const tinyCaret = makeMockDom({
    tier1Rects: [{ left: 150, right: 150, top: 120, bottom: 128, width: 0, height: 8 }], // < 0.5 * 22
  })
  assert.equal(measureDraftGhostGeometry(tinyCaret.overlayEl, tinyCaret.editorEl, tinyCaret.scrollEl), null)

  const leftOfContent = makeMockDom({
    tier1Rects: [{ left: 108, right: 108, top: 120, bottom: 142, width: 0, height: 22 }], // < contentLeft(112) - 1
  })
  assert.equal(measureDraftGhostGeometry(leftOfContent.overlayEl, leftOfContent.editorEl, leftOfContent.scrollEl), null)
})

test('Phase 2 partial acceptance: platform keymap, pendingSelfInsert seamless rebind, debounce swallow, wire index retention, and insertText failure abort', async t => {
  const mkKey = (overrides = {}) => ({
    key: 'ArrowRight',
    ctrlKey: true,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    isComposing: false,
    defaultPrevented: false,
    getModifierState: () => false,
    ...overrides,
  })
  const baseEval = {
    enabled: true,
    phase: 'plain',
    hasClaim: false,
    isFocused: true,
    sessionRunning: false,
    draft: '帮我检查',
    hasPreview: true,
    candidateCount: 3,
    menuOpenOrUnknown: false,
    hasTriggerMenuDom: false,
    imeState: { composing: false, lastCompositionEndAt: 0 },
    editorEl: { hasAttribute: () => false },
    platform: 'windows',
    now: 1000,
  }

  // Platform partial shortcuts: Ctrl+ArrowRight on Windows/Linux, Alt+ArrowRight on macOS.
  assert.deepEqual(evaluateOverlayKeydown({ ...baseEval, platform: 'windows', event: mkKey() }), { kind: 'action', action: 'partial' })
  assert.deepEqual(evaluateOverlayKeydown({ ...baseEval, platform: 'linux', event: mkKey() }), { kind: 'action', action: 'partial' })
  assert.deepEqual(evaluateOverlayKeydown({ ...baseEval, platform: 'macos', event: mkKey() }), { kind: 'yield' })
  assert.deepEqual(
    evaluateOverlayKeydown({ ...baseEval, platform: 'macos', event: mkKey({ ctrlKey: false, altKey: true }) }),
    { kind: 'action', action: 'partial' },
  )
  // Empty preview yields partial shortcut completely.
  assert.deepEqual(evaluateOverlayKeydown({ ...baseEval, hasPreview: false, event: mkKey() }), { kind: 'yield' })

  // Real Host integration for partial acceptance + pendingSelfInsert seamless rebind.
  const f = await fixture(t, { enabled: true })
  await f.enableDraft()
  const api = createClientApi(connectHostFetch(f))
  const store = new NextCueClientStore(api)
  t.after(() => store.dispose())
  await store.refreshSettings(true)

  const editorToken = { id: 'editor-partial' }
  let allowInsert = true
  let forbiddenCalled = false
  const insertedChunks = []
  const envState = {
    sessionId: f.session.id,
    running: false,
    draft: '帮我检查',
    draftRev: 10,
    phase: 'plain',
    hasClaim: false,
    occurrencesCount: 0,
    focused: true,
    collapsed: true,
    atEnd: true,
    editor: editorToken,
    span: { start: 4, end: 4, draftRev: 10 },
  }

  const controller = new NextMessageOverlayController(api, store, () => ({
    sessionId: envState.sessionId,
    running: envState.running,
    draft: envState.draft,
    draftRev: envState.draftRev,
    phase: envState.phase,
    hasClaim: envState.hasClaim,
    occurrencesCount: envState.occurrencesCount,
    locale: 'zh-CN',
    isEditorEditable: () => true,
    isEditorFocused: () => envState.focused,
    isSelectionCollapsedInEditor: () => envState.collapsed,
    isSelectionAtEditorEnd: () => envState.atEnd,
    isSameEditor: captured => captured === envState.editor,
    getEditorIdentity: () => envState.editor,
    isImeActive: () => false,
    isMenuOpenOrUnknown: () => false,
    inputActions: {
      captureInsertion: () => ({ ...envState.span }),
      insertText(text, span) {
        if (!allowInsert) return false
        insertedChunks.push({ text, span })
        return true
      },
      setDraft() { forbiddenCalled = true },
      submit() { forbiddenCalled = true },
    },
  }), 'view-partial')
  t.after(() => controller.dispose())

  // Stream 2 candidates and stall before candidate 3 so we prove acceptPartial aborts the live stream!
  const secondSeen = Promise.withResolvers()
  f.state.stream = async function *() {
    yield delta('{"c":"其他选项"}\n')
    yield delta('{"c":"的代码质量和潜在问题，先输出完整报告。"}\n')
    await forever
  }
  const unsub = controller.subscribe(() => {
    const snap = controller.getSnapshot().prediction
    if (snap.state === 'Streaming' && snap.preview.candidates.length === 2) secondSeen.resolve()
  })
  const pendingStream = controller.triggerManual()
  await secondSeen.promise
  unsub()

  // Switch to candidate index 1 (wire index 1) before partial acceptance.
  assert.equal(controller.cycleCandidate(1), true)
  assert.equal(controller.getSnapshot().prediction.preview.selectedIndex, 1)
  const upstreamSignal = f.state.calls.at(-1).signal
  assert.equal(upstreamSignal.aborted, false)

  // Step 1: acceptPartial synchronously aborts stream & inserts first Chinese semantic phrase.
  assert.equal(controller.acceptPartial(), true)
  assert.equal(upstreamSignal.aborted, true)
  assert.equal(forbiddenCalled, false)
  assert.equal(controller.hasPendingSelfInsert(), true)
  assert.equal(insertedChunks.length, 1)
  const firstChunk = insertedChunks[0].text
  assert.equal(firstChunk, '的代码')
  assert.deepEqual(insertedChunks[0].span, { start: 4, end: 4, draftRev: 10 })
  await pendingStream

  // Simulate selectionchange arriving BEFORE React flushes draftRev -> must NOT prematurely invalidate!
  controller.handleSelectionChange()
  assert.equal(controller.hasPendingSelfInsert(), true)

  // Simulate React delivering self-insert draftRev=11 -> swallows debounce & rebinds single candidate preserving wire index 1!
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const callsBeforeSelfInsert = f.state.calls.length
  envState.draft = '帮我检查' + firstChunk
  envState.draftRev = 11
  envState.span = { start: envState.draft.length, end: envState.draft.length, draftRev: 11 }
  controller.handleDraftOrPhaseChange()

  assert.equal(controller.hasPendingSelfInsert(), false)
  const rebound = controller.getSnapshot().prediction
  assert.equal(rebound.state, 'Ready')
  assert.equal(rebound.preview.candidates.length, 1) // multi-candidate badge hides automatically
  assert.equal(rebound.preview.selectedIndex, 1) // original wire index 1 preserved!
  assert.equal(rebound.preview.consumed, firstChunk.length)
  assert.equal(rebound.guard.draftRev, 11)
  assert.deepEqual(rebound.guard.originalSpan, { start: 7, end: 7, draftRev: 11 })

  // Debounce was swallowed -> advancing 1000ms fires ZERO duplicate requests!
  t.mock.timers.tick(1000)
  for (let i = 0; i < 6; i++) await Promise.resolve()
  assert.equal(f.state.calls.length, callsBeforeSelfInsert)

  // Continue partial acceptance to consume the full remainder cleanly back to Idle without re-debouncing.
  let guardLoops = 0
  while (controller.getSnapshot().prediction.state === 'Ready' && guardLoops < 20) {
    guardLoops += 1
    const prevCount = insertedChunks.length
    assert.equal(controller.acceptPartial(), true)
    const nextChunk = insertedChunks[prevCount].text
    envState.draft += nextChunk
    envState.draftRev += 1
    envState.span = { start: envState.draft.length, end: envState.draft.length, draftRev: envState.draftRev }
    controller.handleDraftOrPhaseChange()
  }
  assert.equal(envState.draft, '帮我检查的代码质量和潜在问题，先输出完整报告。')
  assert.equal(controller.getSnapshot().prediction.state, 'Idle')
  t.mock.timers.tick(1000)
  for (let i = 0; i < 6; i++) await Promise.resolve()
  assert.equal(f.state.calls.length, callsBeforeSelfInsert)

  // insertText returning false immediately aborts to Idle and clears pendingSelfInsert.
  f.state.stream = async function *() {
    yield delta('{"c":"继续补充测试覆盖"}\n')
    yield stop
  }
  await controller.triggerManual()
  assert.equal(controller.getSnapshot().prediction.state, 'Ready')
  allowInsert = false
  assert.equal(controller.acceptPartial(), false)
  assert.equal(controller.hasPendingSelfInsert(), false)
  assert.equal(controller.getSnapshot().prediction.state, 'Idle')

  // Divergent draft during pendingSelfInsert invalidates cleanly.
  allowInsert = true
  await controller.triggerManual()
  assert.equal(controller.acceptPartial(), true)
  assert.equal(controller.hasPendingSelfInsert(), true)
  envState.draft = '用户同时打了别的字'
  envState.draftRev += 1
  envState.span = { start: envState.draft.length, end: envState.draft.length, draftRev: envState.draftRev }
  controller.handleDraftOrPhaseChange()
  assert.equal(controller.hasPendingSelfInsert(), false)
  assert.notEqual(controller.getSnapshot().prediction.state, 'Ready')
})

test('Custom shortcut validation: blocks send/dangerous keys & self-conflicts, supports unbind, macOS advisory, and host describeBinding', async t => {
  const winDefaults = DEFAULT_SHORTCUTS.windows
  const macDefaults = DEFAULT_SHORTCUTS.macos

  // Forbidden send keys, dangerous edit keys, AltGraph, single unmodified printable chars.
  for (const [candidate, expectedError] of [
    ['Enter', 'forbidden_enter'],
    ['Shift+Enter', 'forbidden_enter'],
    ['Ctrl+Enter', 'forbidden_enter'],
    ['Meta+Enter', 'forbidden_enter'],
    ['Backspace', 'forbidden_key'],
    ['Delete', 'forbidden_key'],
    ['Space', 'forbidden_key'],
    ['AltGraph+Enter', 'altgraph_forbidden'],
    ['a', 'needs_modifier'],
    ['Shift+A', 'needs_modifier'],
    ['Ctrl', 'modifier_only'],
  ]) {
    const res = validateShortcutBinding(candidate, {
      platform: 'windows',
      action: 'manual',
      currentPlatformBindings: winDefaults,
    })
    assert.equal(res.ok, false, `expected ${candidate} to be rejected`)
    assert.equal(res.error, expectedError, `mismatch for ${candidate}`)
  }

  // Same-platform self-conflict rejects and names conflicting action.
  const selfConflict = validateShortcutBinding('Tab', {
    platform: 'windows',
    action: 'partial',
    currentPlatformBindings: winDefaults,
  })
  assert.deepEqual(selfConflict, { ok: false, error: 'self_conflict', conflictAction: 'accept' })

  // macOS Ctrl+ArrowRight succeeds with non-blocking macOS Space-switch advisory.
  const macWarn = validateShortcutBinding('Ctrl+ArrowRight', {
    platform: 'macos',
    action: 'partial',
    currentPlatformBindings: macDefaults,
  })
  assert.equal(macWarn.ok, true)
  assert.equal(macWarn.binding, 'Ctrl+ArrowRight')
  assert.equal(macWarn.advisory.macosSpaceSwitch, true)

  // Optional host shortcuts.describeBinding surfaces advisory without blocking legal editor binding.
  const describedCalls = []
  const withHost = validateShortcutBinding('Alt+K', {
    platform: 'windows',
    action: 'manual',
    currentPlatformBindings: winDefaults,
    hostShortcuts: {
      describeBinding(binding) {
        describedCalls.push(binding)
        return { binding, issue: 'unsupported-browser', conflicts: ['app.openCommand'] }
      },
    },
  })
  assert.equal(withHost.ok, true)
  assert.equal(withHost.binding, 'Alt+K')
  assert.deepEqual(describedCalls, [{ code: 'KeyK', modifiers: ['alt'] }])
  assert.equal(withHost.advisory.hostIssue, 'unsupported-browser')
  assert.deepEqual(withHost.advisory.hostConflicts, ['app.openCommand'])

  // Event-to-shortcut builder handles AltGraph and normal combos safely.
  assert.deepEqual(
    buildShortcutFromKeyEvent({
      key: 'k', code: 'KeyK', ctrlKey: false, altKey: true, shiftKey: false, metaKey: false,
      getModifierState: () => false,
    }),
    { ok: true, binding: 'Alt+K' },
  )
  assert.deepEqual(
    buildShortcutFromKeyEvent({
      key: 'Enter', ctrlKey: true, altKey: true, shiftKey: false, metaKey: false,
      getModifierState: k => k === 'AltGraph',
    }),
    { ok: false, error: 'altgraph_forbidden' },
  )

  // Real Host accepts validated custom shortcut, null unbind, and custom performance params.
  const f = await fixture(t, { enabled: true })
  const store = new NextCueClientStore(createClientApi(connectHostFetch(f)))
  t.after(() => store.dispose())
  await store.refreshSettings(true)
  const local = structuredClone(store.getSnapshot().settings.config.local)
  local.shortcuts.windows.manual = 'Alt+K'
  local.shortcuts.windows.previous = null
  local.custom = { inputTokens: 2400, outputTokens: 160, temperature: null, timeoutMs: 3500 }
  const writeRes = await store.writeSection('local', local)
  assert.equal(writeRes.ok, true)
  assert.equal(writeRes.snapshot.config.local.shortcuts.windows.manual, 'Alt+K')
  assert.equal(writeRes.snapshot.config.local.shortcuts.windows.previous, null)
  assert.equal(writeRes.snapshot.config.local.custom.timeoutMs, 3500)
})

test('Read-only plugin conflict detection classifies all 4 honest states + none without probing third-party APIs', async () => {
  const officialBuiltinSlots = [
    { options: { id: 'nextcue-overlay' }, module: 'dsh-nextcue' },
    { options: { id: 'slash-menu' }, module: '@deepseek-ai/dsh-client-ui-input-trigger' },
    { options: { id: 'command-popup' }, module: '@deepseek-ai/dsh-client-ui-commands' },
    { options: { id: 'feedback-dialog' }, module: '@deepseek-ai/dsh-client-ui-message-feedback' },
    { options: { id: 'read-aloud-notice' }, module: '@deepseek-ai/dsh-client-ui-read-aloud' },
    { options: { id: 'reference.session-drop' }, module: '@deepseek-ai/dsh-client-ui-reference' },
  ]

  // Clean environment (self + official DSH overlays + clean inventory) -> 'none'.
  assert.deepEqual(
    evaluatePluginConflicts({
      inventoryStatus: 'ready',
      inventoryEntries: [{ entryId: 'nextcue', moduleName: 'dsh-nextcue', enabled: true, fiberPhase: 'active' }],
      slotEntries: officialBuiltinSlots,
    }),
    { kind: 'none', evidence: [] },
  )

  // State 1: active_coexistence (via inventory active OR competing slot entry).
  const activeInv = evaluatePluginConflicts({
    inventoryStatus: 'ready',
    inventoryEntries: [{ entryId: 'composer-predictions', moduleName: 'dsh-composer-predictions', enabled: true, fiberPhase: 'active' }],
    slotEntries: officialBuiltinSlots,
  })
  assert.equal(activeInv.kind, 'active_coexistence')
  assert.equal(activeInv.evidence[0].source, 'inventory')

  const activeSlot = evaluatePluginConflicts({
    inventoryStatus: 'unavailable',
    inventoryEntries: [],
    slotEntries: [...officialBuiltinSlots, { options: { id: 'codex-ui-composer-prediction' }, module: '@michengai/dsh-codex-ui/composer' }],
  })
  assert.equal(activeSlot.kind, 'active_coexistence')
  assert.equal(activeSlot.evidence[0].source, 'slot')

  // State 2: installed_inactive (installed in inventory but disabled or not active).
  const inactive = evaluatePluginConflicts({
    inventoryStatus: 'ready',
    inventoryEntries: [{ entryId: 'codex-ui-composer', moduleName: '@michengai/dsh-codex-ui/composer', enabled: false, fiberPhase: null }],
    slotEntries: officialBuiltinSlots,
  })
  assert.equal(inactive.kind, 'installed_inactive')

  // State 3: unknown_overlay (third-party overlay registered in conversation.input.overlay).
  const unknownOverlay = evaluatePluginConflicts({
    inventoryStatus: 'ready',
    inventoryEntries: [],
    slotEntries: [...officialBuiltinSlots, { options: { id: 'third-party-helper' }, module: 'dsh-some-other-plugin' }],
  })
  assert.equal(unknownOverlay.kind, 'unknown_overlay')
  assert.equal(unknownOverlay.evidence[0].label, 'third-party-helper')

  // State 4: unknown_status (inventory unavailable / unauthorized / loading).
  assert.equal(
    evaluatePluginConflicts({ inventoryStatus: 'unavailable', inventoryEntries: [], slotEntries: officialBuiltinSlots }).kind,
    'unknown_status',
  )
  assert.equal(
    evaluatePluginConflicts({ inventoryStatus: 'loading', inventoryEntries: [], slotEntries: officialBuiltinSlots }).kind,
    'unknown_status',
  )

  // readPluginInventoryReadOnly handles { ok: true, value }, { ok: false }, missing service, and thrown errors safely.
  assert.deepEqual(await readPluginInventoryReadOnly(undefined), { status: 'unavailable' })
  assert.deepEqual(
    await readPluginInventoryReadOnly({ pluginInventory: { list: async () => ({ ok: false }) } }),
    { status: 'unavailable' },
  )
  assert.deepEqual(
    await readPluginInventoryReadOnly({ pluginInventory: { list: async () => { throw new Error('denied') } } }),
    { status: 'unavailable' },
  )
  // Guard against Cordis proxy getter throwing synchronously on uninjected remote:pluginInventory.
  const throwingProxy = Object.defineProperty({}, 'pluginInventory', {
    get() { throw new Error('cannot get property "remote:pluginInventory" without inject') },
  })
  assert.deepEqual(await readPluginInventoryReadOnly(throwingProxy), { status: 'unavailable' })
  const okRead = await readPluginInventoryReadOnly({
    pluginInventory: {
      list: async () => ({
        ok: true,
        value: { entries: [{ entryId: 'p1', moduleName: 'dsh-composer-predictions', enabled: true, fiberPhase: 'active' }] },
      }),
    },
  })
  assert.equal(okRead.status, 'ready')
  assert.equal(okRead.entries.length, 1)

  // PluginConflictMonitor live slot subscription + dismiss + clean unsubscribe.
  let slotListener = null
  let currentSlots = [...officialBuiltinSlots]
  const monitor = new PluginConflictMonitor(
    () => ({ pluginInventory: { list: async () => ({ ok: true, value: { entries: [] } }) } }),
    {
      inject: () => () => {},
      register: () => () => {},
      entriesOfSlot: () => currentSlots,
      subscribe: (_name, fn) => {
        slotListener = fn
        return () => { slotListener = null }
      },
    },
  )
  const unbind = monitor.bindSlotSubscription()
  await monitor.refresh()
  assert.equal(monitor.getSnapshot().report.kind, 'none')
  currentSlots = [...officialBuiltinSlots, { options: { id: 'composer-predictions' }, module: 'dsh-composer-predictions' }]
  slotListener?.()
  assert.equal(monitor.getSnapshot().report.kind, 'active_coexistence')
  monitor.dismiss()
  assert.equal(monitor.getSnapshot().dismissed, true)
  unbind()
  monitor.dispose()
  assert.equal(slotListener, null)
})
