// Pure-ish Phase 1 next-message overlay controller (decoupled from React/DOM for deterministic unit testing).
import type {
  ApiFailure,
  ModelRef,
  NextCueConfig,
  PredictionGuard,
  PredictionState,
  Preview,
  RequestKey,
  RouteFailureCode,
  TurnAnchor,
} from '../shared/contracts.ts'
import type { NextCueClientApi } from './api.ts'
import type { SafeInputActions, TokenSpan } from './dsh.ts'
import { isRouteFailure } from './guards.ts'
import type { NextCueClientStore } from './store.ts'

export type RouteStatusNotice = {
  readonly code: RouteFailureCode
  readonly route: ModelRef
}

export type OverlayEnvironment = {
  readonly sessionId: string
  readonly running: boolean
  readonly draft: string
  readonly draftRev: number
  readonly phase: string
  readonly hasClaim: boolean
  readonly isEditorEditable: () => boolean
  readonly isEditorFocused: () => boolean
  readonly isSelectionCollapsedInEditor: () => boolean
  readonly isSameEditor: (capturedEditor: unknown) => boolean
  readonly getEditorIdentity: () => unknown
  readonly isImeActive: () => boolean
  readonly isMenuOpenOrUnknown: () => boolean
  readonly inputActions: SafeInputActions
}

export type OverlayControllerSnapshot = {
  readonly prediction: PredictionState
  readonly statusNotice: RouteStatusNotice | null
}

function createViewId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `nextcue-view-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function createRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `nextcue-req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function sameSpan(a: TokenSpan, b: TokenSpan): boolean {
  return a.start === b.start && a.end === b.end && a.draftRev === b.draftRev
}

export class NextMessageOverlayController {
  readonly viewId: string
  private readonly api: NextCueClientApi
  private readonly store: NextCueClientStore
  private readonly getEnv: () => OverlayEnvironment
  private readonly listeners = new Set<() => void>()

  private prediction: PredictionState = { state: 'Idle' }
  private statusNotice: RouteStatusNotice | null = null
  private guardEditor: unknown = null
  private generation = 0

  // Running edge & live anchor state
  private hasObservedInitialRunning = false
  private prevRunning = false
  private runningEdgeEpoch = 0
  private liveAnchor: { anchor: TurnAnchor; epoch: number; policyRev: string } | null = null
  private anchorController: AbortController | null = null
  private disposed = false

  private snapshotCache: OverlayControllerSnapshot = {
    prediction: this.prediction,
    statusNotice: this.statusNotice,
  }

  constructor(
    api: NextCueClientApi,
    store: NextCueClientStore,
    getEnv: () => OverlayEnvironment,
    viewId?: string,
  ) {
    this.api = api
    this.store = store
    this.getEnv = getEnv
    this.viewId = viewId ?? createViewId()
  }

  getSnapshot = (): OverlayControllerSnapshot => this.snapshotCache

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit(): void {
    this.snapshotCache = {
      prediction: this.prediction,
      statusNotice: this.statusNotice,
    }
    for (const listener of [...this.listeners]) {
      try {
        listener()
      } catch {
        // Isolate subscriber errors.
      }
    }
  }

  private isPolicyEligible(config: NextCueConfig | undefined): boolean {
    return !!(
      config &&
      config.line.enabled &&
      config.line.nextMessage &&
      config.privacy.permissions.sessionContext
    )
  }

  private isInputEligibleForEmptyNextMessage(env: OverlayEnvironment): boolean {
    return (
      env.phase === 'plain' &&
      !env.hasClaim &&
      env.draft === '' &&
      env.isEditorEditable() &&
      !env.isImeActive() &&
      !env.isMenuOpenOrUnknown()
    )
  }

  private abortAnchorRequest(): void {
    if (this.anchorController) {
      this.anchorController.abort()
      this.anchorController = null
    }
  }

  private abortPredictionGuard(): void {
    if (
      this.prediction.state === 'Requesting' ||
      this.prediction.state === 'Streaming' ||
      this.prediction.state === 'Ready'
    ) {
      this.prediction.guard.controller.abort()
    }
    this.guardEditor = null
  }

  invalidate(nextState: 'Idle' | 'Dismissed' = 'Idle', clearNotice = false): void {
    this.generation += 1
    this.abortPredictionGuard()
    const changed =
      this.prediction.state !== nextState || (clearNotice && this.statusNotice !== null)
    this.prediction = { state: nextState }
    if (clearNotice) this.statusNotice = null
    if (changed) this.emit()
  }

  dismissStatusNotice(): void {
    if (this.statusNotice !== null) {
      this.statusNotice = null
      this.emit()
    }
  }

  handlePolicyInvalidation(): void {
    this.abortAnchorRequest()
    this.liveAnchor = null
    this.invalidate('Idle', true)
  }

  handleEditorReplaced(): void {
    this.invalidate('Idle', false)
  }

  handleSessionChanged(): void {
    this.abortAnchorRequest()
    this.liveAnchor = null
    this.hasObservedInitialRunning = false
    this.prevRunning = false
    this.runningEdgeEpoch += 1
    this.invalidate('Idle', true)
  }

  handleBlur(): void {
    this.invalidate('Idle', false)
  }

  handleDraftOrPhaseChange(): void {
    const env = this.getEnv()
    if (env.draft !== '' || env.phase !== 'plain' || env.hasClaim) {
      this.invalidate('Idle', true)
      return
    }
    if (
      this.prediction.state === 'Requesting' ||
      this.prediction.state === 'Streaming' ||
      this.prediction.state === 'Ready'
    ) {
      if (this.prediction.guard.draftRev !== env.draftRev) {
        this.invalidate('Idle', false)
      }
    }
  }

  handleSelectionChange(): void {
    if (
      this.prediction.state !== 'Requesting' &&
      this.prediction.state !== 'Streaming' &&
      this.prediction.state !== 'Ready'
    ) {
      return
    }
    const env = this.getEnv()
    if (
      !env.isSameEditor(this.guardEditor) ||
      !env.isEditorFocused() ||
      !env.isSelectionCollapsedInEditor()
    ) {
      this.invalidate('Idle', false)
      return
    }
    try {
      const currentSpan = env.inputActions.captureInsertion()
      if (!sameSpan(currentSpan, this.prediction.guard.originalSpan)) {
        this.invalidate('Idle', false)
      }
    } catch {
      this.invalidate('Idle', false)
    }
  }

  handleRunningChange(running: boolean): void {
    if (this.disposed) return
    const env = this.getEnv()
    const settings = this.store.getSnapshot().settings

    if (!this.hasObservedInitialRunning) {
      this.hasObservedInitialRunning = true
      this.prevRunning = running
      if (running) {
        this.beginRunningTurn(env, settings?.config, settings?.policyRev)
      }
      return
    }

    if (running === this.prevRunning) return
    const wasRunning = this.prevRunning
    this.prevRunning = running

    if (running) {
      this.beginRunningTurn(env, settings?.config, settings?.policyRev)
      return
    }

    // Observed true -> false edge in THIS view!
    if (wasRunning && !running) {
      const finishedEpoch = this.runningEdgeEpoch
      this.runningEdgeEpoch += 1
      // Any in-flight /turn(running) arriving after the falling edge MUST be discarded.
      this.abortAnchorRequest()

      const anchorRecord = this.liveAnchor
      if (
        anchorRecord &&
        anchorRecord.epoch === finishedEpoch &&
        anchorRecord.anchor.sessionId === env.sessionId &&
        this.isPolicyEligible(settings?.config) &&
        settings?.policyRev === anchorRecord.policyRev &&
        this.isInputEligibleForEmptyNextMessage(env)
      ) {
        void this.startPrediction(anchorRecord.anchor, 'completed')
      }
    }
  }

  private beginRunningTurn(
    env: OverlayEnvironment,
    config: NextCueConfig | undefined,
    policyRev: string | undefined,
  ): void {
    this.runningEdgeEpoch += 1
    const epoch = this.runningEdgeEpoch
    this.abortAnchorRequest()
    this.liveAnchor = null
    this.invalidate('Idle', false)

    if (!this.isPolicyEligible(config) || !policyRev) return

    const controller = new AbortController()
    this.anchorController = controller
    const req = { sessionId: env.sessionId, viewId: this.viewId, phase: 'running' as const }

    void this.api.requestTurn(req, controller.signal).then(res => {
      if (this.anchorController === controller) this.anchorController = null
      if (this.disposed || controller.signal.aborted) return
      // Late anchor arriving after the falling edge (or new turn / session change) MUST be discarded.
      if (epoch !== this.runningEdgeEpoch || !this.prevRunning) return
      if (!res.ok) {
        if (res.failure?.code === 'stale') {
          void this.store.refreshSettings(true)
        }
        return
      }
      const latestSettings = this.store.getSnapshot().settings
      if (!latestSettings || latestSettings.policyRev !== res.data.policyRev) {
        void this.store.refreshSettings(true)
        return
      }
      this.liveAnchor = {
        anchor: res.data,
        epoch,
        policyRev: res.data.policyRev,
      }
    })
  }

  /** If settings finished loading while a turn is already running, obtain the live running anchor. */
  syncRunningAnchorIfNeeded(): void {
    if (this.disposed) return
    const env = this.getEnv()
    const settings = this.store.getSnapshot().settings
    if (
      env.running &&
      this.prevRunning &&
      !this.liveAnchor &&
      !this.anchorController &&
      this.isPolicyEligible(settings?.config) &&
      settings?.policyRev
    ) {
      this.beginRunningTurn(env, settings.config, settings.policyRev)
    }
  }

  async triggerManual(): Promise<void> {
    if (this.disposed) return
    const env = this.getEnv()
    const settings = this.store.getSnapshot().settings
    if (!settings || !this.isPolicyEligible(settings.config)) return
    if (env.running) return
    if (!this.isInputEligibleForEmptyNextMessage(env)) return
    if (!env.isEditorFocused() || !env.isSelectionCollapsedInEditor()) return

    // Reuse a valid real-time anchor from this view if policyRev & session still match.
    const reusable =
      this.liveAnchor &&
      this.liveAnchor.anchor.sessionId === env.sessionId &&
      this.liveAnchor.policyRev === settings.policyRev
        ? this.liveAnchor.anchor
        : null

    if (reusable) {
      await this.startPrediction(reusable, 'manual')
      return
    }

    // Otherwise request a manual-only latest_completed anchor. Never reuse it for automatic triggers.
    this.generation += 1
    const gen = this.generation
    this.abortPredictionGuard()
    const anchorAbort = new AbortController()
    const turnReq = {
      sessionId: env.sessionId,
      viewId: this.viewId,
      phase: 'latest_completed' as const,
    }
    const turnRes = await this.api.requestTurn(turnReq, anchorAbort.signal)
    if (this.disposed || gen !== this.generation) return
    if (!turnRes.ok) {
      if (turnRes.failure?.code === 'stale') {
        void this.store.refreshSettings(true)
      } else if (turnRes.failure) {
        this.handleFailure(turnRes.failure, env.sessionId)
      }
      return
    }

    // Re-verify editor/input invariants after turn round-trip.
    const freshEnv = this.getEnv()
    const freshSettings = this.store.getSnapshot().settings
    if (
      !freshSettings ||
      freshSettings.policyRev !== turnRes.data.policyRev ||
      freshEnv.sessionId !== env.sessionId ||
      freshEnv.running ||
      !this.isPolicyEligible(freshSettings.config) ||
      !this.isInputEligibleForEmptyNextMessage(freshEnv) ||
      !freshEnv.isEditorFocused() ||
      !freshEnv.isSelectionCollapsedInEditor()
    ) {
      return
    }

    await this.startPrediction(turnRes.data, 'manual')
  }

  private async startPrediction(
    anchor: TurnAnchor,
    trigger: 'completed' | 'manual',
  ): Promise<void> {
    if (this.disposed) return
    const env = this.getEnv()
    const settings = this.store.getSnapshot().settings
    if (!settings || settings.policyRev !== anchor.policyRev || !this.isPolicyEligible(settings.config)) {
      return
    }
    if (
      env.sessionId !== anchor.sessionId ||
      env.running ||
      !this.isInputEligibleForEmptyNextMessage(env) ||
      !env.isEditorFocused() ||
      !env.isSelectionCollapsedInEditor()
    ) {
      return
    }

    // Capture originalSpan BEFORE sending request and verify draftRev + empty collapsed span.
    let originalSpan: TokenSpan
    try {
      originalSpan = env.inputActions.captureInsertion()
    } catch {
      return
    }
    if (originalSpan.draftRev !== env.draftRev || originalSpan.start !== originalSpan.end) {
      return
    }

    const editorIdentity = env.getEditorIdentity()
    if (!editorIdentity) return

    this.generation += 1
    const gen = this.generation
    this.abortPredictionGuard()

    const controller = new AbortController()
    const key: RequestKey = {
      requestId: createRequestId(),
      viewId: this.viewId,
      sessionId: anchor.sessionId,
      turnId: anchor.turnId,
      policyRev: anchor.policyRev,
      draftRev: env.draftRev,
    }
    const guard: PredictionGuard = {
      ...key,
      originalSpan,
      draftSnapshot: env.draft,
      controller,
    }

    this.guardEditor = editorIdentity
    this.prediction = { state: 'Requesting', guard }
    this.emit()

    const isStillCurrent = (): boolean => {
      if (this.disposed || gen !== this.generation || controller.signal.aborted) return false
      const curEnv = this.getEnv()
      const curSettings = this.store.getSnapshot().settings
      if (!curSettings || curSettings.policyRev !== guard.policyRev || !this.isPolicyEligible(curSettings.config)) {
        return false
      }
      if (
        curEnv.sessionId !== guard.sessionId ||
        curEnv.running ||
        curEnv.draft !== guard.draftSnapshot ||
        curEnv.draftRev !== guard.draftRev ||
        !this.isInputEligibleForEmptyNextMessage(curEnv) ||
        !curEnv.isSameEditor(this.guardEditor) ||
        !curEnv.isEditorFocused() ||
        !curEnv.isSelectionCollapsedInEditor()
      ) {
        return false
      }
      return true
    }

    const res = await this.api.predictNextMessage(
      key,
      trigger,
      candidate => {
        if (!isStillCurrent()) {
          controller.abort()
          return
        }
        if (this.prediction.state === 'Requesting') {
          const preview: Preview = {
            candidates: [{ index: candidate.index, text: candidate.text }],
            selectedIndex: candidate.index,
            consumed: 0,
          }
          this.prediction = { state: 'Streaming', guard, preview }
          this.statusNotice = null
          this.emit()
        } else if (this.prediction.state === 'Streaming' && this.prediction.guard === guard) {
          const nextCandidates = [
            ...this.prediction.preview.candidates,
            { index: candidate.index, text: candidate.text },
          ]
          this.prediction = {
            state: 'Streaming',
            guard,
            preview: {
              ...this.prediction.preview,
              candidates: nextCandidates,
            },
          }
          this.emit()
        }
      },
      controller.signal,
    )

    if (this.disposed || gen !== this.generation) return

    if (!res.ok) {
      if (res.aborted || controller.signal.aborted) {
        this.invalidate('Idle', false)
        return
      }
      if (res.failure) {
        this.handleFailure(res.failure, guard.sessionId)
      } else {
        // Host non-JSON auth/transport error: silent exit, never display raw response text.
        this.invalidate('Idle', false)
      }
      return
    }

    const streamResult = res.result
    if (streamResult.kind === 'aborted') {
      this.invalidate('Idle', false)
      return
    }
    if (streamResult.kind === 'none') {
      this.invalidate('Idle', false)
      return
    }
    if (streamResult.kind === 'error') {
      this.handleFailure(streamResult.failure, guard.sessionId)
      return
    }

    // streamResult.kind === 'done'
    const activeAfterStream = this.getActivePreview()
    if (
      !isStillCurrent() ||
      !activeAfterStream ||
      activeAfterStream.guard !== guard ||
      activeAfterStream.preview.candidates.length !== streamResult.count
    ) {
      this.invalidate('Idle', false)
      return
    }

    this.prediction = {
      state: 'Ready',
      guard,
      preview: activeAfterStream.preview,
    }
    this.emit()
  }

  private handleFailure(failure: ApiFailure, sessionId: string): void {
    this.generation += 1
    this.abortPredictionGuard()

    if (failure.code === 'stale') {
      this.liveAnchor = null
      this.prediction = { state: 'Idle' }
      this.emit()
      void this.store.refreshSettings(true)
      return
    }

    if (failure.code === 'budget_paused') {
      this.prediction = { state: 'BudgetPaused' }
      this.emit()
      return
    }

    this.prediction = { state: 'Error', ...failure }
    if (isRouteFailure(failure)) {
      if (this.store.claimRouteNotice(sessionId, failure.code, failure.route)) {
        this.statusNotice = { code: failure.code, route: failure.route }
      }
    }
    this.emit()
  }

  getActivePreview(): { readonly guard: PredictionGuard; readonly preview: Preview } | null {
    if (this.prediction.state === 'Streaming' || this.prediction.state === 'Ready') {
      return { guard: this.prediction.guard, preview: this.prediction.preview }
    }
    return null
  }

  cycleCandidate(delta: 1 | -1): boolean {
    const active = this.getActivePreview()
    if (!active || active.preview.candidates.length <= 1) return false
    const { guard, preview } = active
    const idx = preview.candidates.findIndex(c => c.index === preview.selectedIndex)
    const currentPos = idx >= 0 ? idx : 0
    const nextPos = (currentPos + delta + preview.candidates.length) % preview.candidates.length
    const nextCandidate = preview.candidates[nextPos]
    if (!nextCandidate) return false

    this.prediction = {
      state: this.prediction.state as 'Streaming' | 'Ready',
      guard,
      preview: {
        ...preview,
        selectedIndex: nextCandidate.index,
      },
    }
    this.emit()
    return true
  }

  dismissPreview(): boolean {
    if (
      this.prediction.state === 'Requesting' ||
      this.prediction.state === 'Streaming' ||
      this.prediction.state === 'Ready'
    ) {
      this.invalidate('Dismissed', false)
      return true
    }
    if (this.statusNotice !== null) {
      this.dismissStatusNotice()
      return true
    }
    return false
  }

  /**
   * Tab full acceptance: strictly re-verify same editor, focus, collapsed selection,
   * originalSpan & draftRev, then invoke ONLY inputActions.insertText(text, originalSpan).
   * Never calls setDraft, submit, or synthesizes send keys.
   */
  acceptFull(): boolean {
    const active = this.getActivePreview()
    if (!active) return false
    const { guard, preview } = active
    const selected = preview.candidates.find(c => c.index === preview.selectedIndex)
    if (!selected) {
      this.invalidate('Idle', false)
      return false
    }

    const env = this.getEnv()
    const settings = this.store.getSnapshot().settings
    if (
      !settings ||
      settings.policyRev !== guard.policyRev ||
      !this.isPolicyEligible(settings.config) ||
      env.sessionId !== guard.sessionId ||
      env.running ||
      env.draft !== guard.draftSnapshot ||
      env.draftRev !== guard.draftRev ||
      !this.isInputEligibleForEmptyNextMessage(env) ||
      !env.isSameEditor(this.guardEditor) ||
      !env.isEditorFocused() ||
      !env.isSelectionCollapsedInEditor()
    ) {
      this.invalidate('Idle', false)
      return false
    }

    let currentSpan: TokenSpan
    try {
      currentSpan = env.inputActions.captureInsertion()
    } catch {
      this.invalidate('Idle', false)
      return false
    }
    if (!sameSpan(currentSpan, guard.originalSpan)) {
      this.invalidate('Idle', false)
      return false
    }

    // Abort in-flight stream synchronously before inserting so late frames cannot revive preview.
    const textToInsert = selected.text.slice(preview.consumed)
    const spanToUse = guard.originalSpan
    this.invalidate('Idle', true)

    let inserted = false
    try {
      inserted = env.inputActions.insertText(textToInsert, spanToUse) === true
    } catch {
      inserted = false
    }
    return inserted
  }

  dispose(): void {
    this.disposed = true
    this.abortAnchorRequest()
    this.invalidate('Idle', true)
    this.liveAnchor = null
    this.listeners.clear()
  }
}
