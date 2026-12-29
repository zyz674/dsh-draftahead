// Phase 1 & Phase 2 overlay controller: next-message edge/manual prediction,
// 800ms debounced draft continuation, manual draft trigger, and pendingSelfInsert partial acceptance.
import { countEffectiveGraphemes, extractNextChunk } from '../shared/chunker.ts'
import { LIMITS } from '../shared/constants.ts'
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
  readonly occurrencesCount?: number
  readonly locale?: string
  readonly isEditorEditable: () => boolean
  readonly isEditorFocused: () => boolean
  readonly isSelectionCollapsedInEditor: () => boolean
  readonly isSelectionAtEditorEnd?: () => boolean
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

type PredictionOriginMode = 'next_message' | 'draft_continuation'

type PendingSelfInsert = {
  readonly kind: 'partial' | 'full'
  readonly expectedDraft: string
  readonly baseDraftRev: number
  readonly newConsumed: number
  readonly selectedCandidate: { readonly index: 0 | 1 | 2; readonly text: string }
  readonly requestKey: RequestKey
  readonly editorIdentity: unknown
  readonly hasRemainder: boolean
  readonly mode: PredictionOriginMode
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

/**
 * Pure whitespace differences (leading/trailing spaces, multiple spaces, extra newlines)
 * collapse identically for substantive-change comparison, without mutating raw draft sent to Host.
 */
export function normalizeDraftForComparison(draft: string): string {
  return draft.trim().replace(/\s+/gu, ' ')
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
  private guardMode: PredictionOriginMode = 'next_message'
  private generation = 0

  // Running edge & live anchor state
  private hasObservedInitialRunning = false
  private prevRunning = false
  private runningEdgeEpoch = 0
  private liveAnchor: { anchor: TurnAnchor; epoch: number; policyRev: string } | null = null
  private runningAnchorController: AbortController | null = null
  // Transient anchor controller for manual latest_completed and draft idle /turn calls.
  private transientAnchorController: AbortController | null = null

  // Mode B draft debounce & partial-acceptance self-insert state
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private lastRequestedDraftNorm: string | null = null
  private lastObservedDraft: string | null = null
  private lastObservedDraftRev = -1
  private pendingSelfInsert: PendingSelfInsert | null = null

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

  hasPendingSelfInsert(): boolean {
    return this.pendingSelfInsert !== null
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

  private isNextMessagePolicyEligible(config: NextCueConfig | undefined): boolean {
    return !!(
      config &&
      config.line.enabled &&
      config.line.nextMessage &&
      config.privacy.permissions.sessionContext
    )
  }

  private isDraftPolicyEligible(config: NextCueConfig | undefined): boolean {
    return !!(
      config &&
      config.line.enabled &&
      config.line.draftContinuation &&
      config.privacy.permissions.draft &&
      config.privacy.permissions.sessionContext
    )
  }

  private isModePolicyEligible(config: NextCueConfig | undefined, mode: PredictionOriginMode): boolean {
    return mode === 'next_message'
      ? this.isNextMessagePolicyEligible(config)
      : this.isDraftPolicyEligible(config)
  }

  private hasNoOccurrences(env: OverlayEnvironment): boolean {
    return (env.occurrencesCount ?? 0) === 0
  }

  private isSelectionAtEnd(env: OverlayEnvironment): boolean {
    if (!env.isSelectionCollapsedInEditor()) return false
    return env.isSelectionAtEditorEnd ? env.isSelectionAtEditorEnd() : true
  }

  private isInputEligibleForEmptyNextMessage(env: OverlayEnvironment): boolean {
    return (
      env.phase === 'plain' &&
      !env.hasClaim &&
      env.draft === '' &&
      this.hasNoOccurrences(env) &&
      env.isEditorEditable() &&
      !env.isImeActive() &&
      !env.isMenuOpenOrUnknown()
    )
  }

  private isInputEligibleForDraftContinuation(env: OverlayEnvironment): boolean {
    return (
      env.phase === 'plain' &&
      !env.hasClaim &&
      !env.running &&
      env.draft !== '' &&
      this.hasNoOccurrences(env) &&
      env.isEditorEditable() &&
      env.isEditorFocused() &&
      this.isSelectionAtEnd(env) &&
      !env.isImeActive() &&
      !env.isMenuOpenOrUnknown()
    )
  }

  private clearDebounceTimer(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
  }

  private abortRunningAnchorRequest(): void {
    if (this.runningAnchorController) {
      this.runningAnchorController.abort()
      this.runningAnchorController = null
    }
  }

  private abortTransientAnchorRequest(): void {
    if (this.transientAnchorController) {
      this.transientAnchorController.abort()
      this.transientAnchorController = null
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
    this.clearDebounceTimer()
    this.abortTransientAnchorRequest()
    this.pendingSelfInsert = null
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
    this.abortRunningAnchorRequest()
    this.liveAnchor = null
    this.lastRequestedDraftNorm = null
    this.invalidate('Idle', true)
  }

  handleEditorReplaced(): void {
    this.invalidate('Idle', false)
  }

  handleSessionChanged(): void {
    this.abortRunningAnchorRequest()
    this.liveAnchor = null
    this.hasObservedInitialRunning = false
    this.prevRunning = false
    this.runningEdgeEpoch += 1
    this.lastRequestedDraftNorm = null
    this.lastObservedDraft = null
    this.lastObservedDraftRev = -1
    this.invalidate('Idle', true)
  }

  handleBlur(): void {
    this.invalidate('Idle', false)
  }

  /**
   * Safety net called on the next animation frame after insertText if expectedDraft
   * never arrived (e.g. concurrent typing or Lexical state divergence).
   */
  expirePendingSelfInsert(): void {
    if (!this.pendingSelfInsert) return
    this.invalidate('Idle', false)
  }

  private completePendingSelfInsert(pending: PendingSelfInsert, env: OverlayEnvironment): void {
    this.pendingSelfInsert = null
    this.clearDebounceTimer()
    this.lastObservedDraft = env.draft
    this.lastObservedDraftRev = env.draftRev
    this.lastRequestedDraftNorm = normalizeDraftForComparison(env.draft)

    if (!pending.hasRemainder) {
      this.generation += 1
      this.guardEditor = null
      if (this.prediction.state !== 'Idle') {
        this.prediction = { state: 'Idle' }
        this.emit()
      }
      return
    }

    // Re-verify all invariants before rebinding remaining text as single-candidate Ready preview.
    const settings = this.store.getSnapshot().settings
    if (
      !settings ||
      settings.policyRev !== pending.requestKey.policyRev ||
      !this.isModePolicyEligible(settings.config, pending.mode) ||
      env.sessionId !== pending.requestKey.sessionId ||
      env.running ||
      env.phase !== 'plain' ||
      env.hasClaim ||
      !this.hasNoOccurrences(env) ||
      !env.isEditorEditable() ||
      !env.isSameEditor(pending.editorIdentity) ||
      !env.isEditorFocused() ||
      !this.isSelectionAtEnd(env) ||
      env.isImeActive() ||
      env.isMenuOpenOrUnknown()
    ) {
      this.invalidate('Idle', false)
      return
    }

    let newSpan: TokenSpan
    try {
      newSpan = env.inputActions.captureInsertion()
    } catch {
      this.invalidate('Idle', false)
      return
    }
    if (newSpan.draftRev !== env.draftRev || newSpan.start !== newSpan.end) {
      this.invalidate('Idle', false)
      return
    }

    const alreadyAborted = new AbortController()
    alreadyAborted.abort()
    const reboundGuard: PredictionGuard = {
      ...pending.requestKey,
      draftRev: env.draftRev,
      originalSpan: newSpan,
      draftSnapshot: env.draft,
      controller: alreadyAborted,
    }
    const reboundPreview: Preview = {
      candidates: [pending.selectedCandidate],
      selectedIndex: pending.selectedCandidate.index,
      consumed: pending.newConsumed,
    }

    this.guardEditor = pending.editorIdentity
    this.guardMode = pending.mode
    this.prediction = {
      state: 'Ready',
      guard: reboundGuard,
      preview: reboundPreview,
    }
    this.emit()
  }

  handleDraftOrPhaseChange(): void {
    if (this.disposed) return
    const env = this.getEnv()

    // 1. Check pending self-insert first (swallows debounce and rebinds partial remainder on the same frame).
    if (this.pendingSelfInsert) {
      const pending = this.pendingSelfInsert
      if (env.draft === pending.expectedDraft && env.draftRev > pending.baseDraftRev) {
        this.completePendingSelfInsert(pending, env)
        return
      }
      if (
        env.draftRev === pending.baseDraftRev &&
        env.draft === this.lastObservedDraft &&
        env.phase === 'plain' &&
        !env.hasClaim &&
        this.hasNoOccurrences(env)
      ) {
        // React has not flushed the self-insert draftRev yet.
        return
      }
      // Draft, phase, claim, or occurrences diverged from expected self-insert -> abort safely.
      this.pendingSelfInsert = null
      this.invalidate('Idle', false)
    }

    // 2. Non-plain, claimed, running, or reference-chip states always clear preview & debounce.
    if (env.phase !== 'plain' || env.hasClaim || env.running || !this.hasNoOccurrences(env)) {
      this.lastObservedDraft = env.draft
      this.lastObservedDraftRev = env.draftRev
      this.invalidate('Idle', true)
      return
    }

    // 3. Empty box: clear draft comparison state; invalidate if a non-empty or stale guard exists.
    if (env.draft === '') {
      this.lastRequestedDraftNorm = null
      this.lastObservedDraft = ''
      this.lastObservedDraftRev = env.draftRev
      this.clearDebounceTimer()
      if (this.prediction.state === 'Debouncing') {
        this.invalidate('Idle', false)
        return
      }
      if (
        this.prediction.state === 'Requesting' ||
        this.prediction.state === 'Streaming' ||
        this.prediction.state === 'Ready'
      ) {
        if (this.prediction.guard.draftSnapshot !== '' || this.prediction.guard.draftRev !== env.draftRev) {
          this.invalidate('Idle', false)
        }
      }
      return
    }

    // 4. Non-empty draft: ignore duplicate notifications for the exact same (draft, draftRev).
    const sameDraftState =
      this.lastObservedDraft === env.draft && this.lastObservedDraftRev === env.draftRev
    this.lastObservedDraft = env.draft
    this.lastObservedDraftRev = env.draftRev

    // Invalidate any active guard whose snapshot/revision no longer matches.
    if (
      this.prediction.state === 'Requesting' ||
      this.prediction.state === 'Streaming' ||
      this.prediction.state === 'Ready'
    ) {
      if (this.prediction.guard.draftSnapshot !== env.draft || this.prediction.guard.draftRev !== env.draftRev) {
        this.invalidate('Idle', true)
      } else if (sameDraftState) {
        return
      }
    } else if (sameDraftState) {
      return
    }

    // 5. Schedule debounced draft continuation when all gates & thresholds are met.
    this.clearDebounceTimer()
    if (this.prediction.state === 'BudgetPaused') {
      return
    }

    const settings = this.store.getSnapshot().settings
    if (
      !settings ||
      !this.isDraftPolicyEligible(settings.config) ||
      !this.isInputEligibleForDraftContinuation(env)
    ) {
      if (this.prediction.state === 'Debouncing') {
        this.invalidate('Idle', false)
      }
      return
    }

    if (countEffectiveGraphemes(env.draft) < LIMITS.minDraftChars) {
      if (this.prediction.state === 'Debouncing') {
        this.invalidate('Idle', false)
      }
      return
    }

    const normalized = normalizeDraftForComparison(env.draft)
    if (!normalized || normalized === this.lastRequestedDraftNorm) {
      if (this.prediction.state === 'Debouncing') {
        this.invalidate('Idle', false)
      }
      return
    }

    const scheduledDraft = env.draft
    const scheduledDraftRev = env.draftRev
    const scheduledPolicyRev = settings.policyRev
    const scheduledSessionId = env.sessionId
    const scheduledEditor = env.getEditorIdentity()
    if (!scheduledEditor) return

    this.generation += 1
    const scheduledGen = this.generation
    this.abortTransientAnchorRequest()
    this.prediction = { state: 'Debouncing', draftRev: scheduledDraftRev }
    this.emit()

    const delayMs = settings.config.line.debounceMs
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      if (this.disposed || scheduledGen !== this.generation) return
      const freshEnv = this.getEnv()
      const freshSettings = this.store.getSnapshot().settings
      if (
        !freshSettings ||
        freshSettings.policyRev !== scheduledPolicyRev ||
        !this.isDraftPolicyEligible(freshSettings.config) ||
        freshEnv.sessionId !== scheduledSessionId ||
        freshEnv.draft !== scheduledDraft ||
        freshEnv.draftRev !== scheduledDraftRev ||
        !freshEnv.isSameEditor(scheduledEditor) ||
        !this.isInputEligibleForDraftContinuation(freshEnv) ||
        countEffectiveGraphemes(freshEnv.draft) < LIMITS.minDraftChars
      ) {
        if (this.prediction.state === 'Debouncing') {
          this.invalidate('Idle', false)
        }
        return
      }
      void this.startDraftPrediction('pause')
    }, delayMs)
  }

  handleSelectionChange(): void {
    if (this.disposed) return

    // Do not prematurely invalidate during the synchronous/microtask self-insert commit window.
    if (this.pendingSelfInsert) {
      const env = this.getEnv()
      if (
        env.draft === this.pendingSelfInsert.expectedDraft &&
        env.draftRev > this.pendingSelfInsert.baseDraftRev
      ) {
        this.completePendingSelfInsert(this.pendingSelfInsert, env)
      }
      return
    }

    if (this.prediction.state === 'Debouncing') {
      const env = this.getEnv()
      if (!env.isEditorFocused() || !this.isSelectionAtEnd(env)) {
        this.invalidate('Idle', false)
      }
      return
    }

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
      !this.isSelectionAtEnd(env)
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
      this.abortRunningAnchorRequest()

      const anchorRecord = this.liveAnchor
      if (
        anchorRecord &&
        anchorRecord.epoch === finishedEpoch &&
        anchorRecord.anchor.sessionId === env.sessionId &&
        this.isNextMessagePolicyEligible(settings?.config) &&
        settings?.policyRev === anchorRecord.policyRev &&
        this.isInputEligibleForEmptyNextMessage(env)
      ) {
        void this.startNextMessagePrediction(anchorRecord.anchor, 'completed')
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
    this.abortRunningAnchorRequest()
    this.liveAnchor = null
    this.invalidate('Idle', false)

    if (!this.isNextMessagePolicyEligible(config) || !policyRev) return

    const controller = new AbortController()
    this.runningAnchorController = controller
    const req = { sessionId: env.sessionId, viewId: this.viewId, phase: 'running' as const }

    void this.api.requestTurn(req, controller.signal).then(res => {
      if (this.runningAnchorController === controller) this.runningAnchorController = null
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
      !this.runningAnchorController &&
      this.isNextMessagePolicyEligible(settings?.config) &&
      settings?.policyRev
    ) {
      this.beginRunningTurn(env, settings.config, settings.policyRev)
    }
  }

  async triggerManual(): Promise<void> {
    if (this.disposed) return
    if (this.prediction.state === 'BudgetPaused') return
    const env = this.getEnv()
    const settings = this.store.getSnapshot().settings
    if (!settings || env.running) return

    // Non-empty draft: manual draft continuation bypasses debounce & minDraftChars,
    // while strictly enforcing all 4 draft permissions + collapsed end + zero reference chips.
    if (env.draft !== '') {
      if (
        !this.isDraftPolicyEligible(settings.config) ||
        !this.isInputEligibleForDraftContinuation(env) ||
        !/\S/u.test(env.draft)
      ) {
        return
      }
      await this.startDraftPrediction('manual')
      return
    }

    // Empty box: Phase 1 next-message manual flow.
    if (!this.isNextMessagePolicyEligible(settings.config)) return
    if (!this.isInputEligibleForEmptyNextMessage(env)) return
    if (!env.isEditorFocused() || !this.isSelectionAtEnd(env)) return

    const reusable =
      this.liveAnchor &&
      this.liveAnchor.anchor.sessionId === env.sessionId &&
      this.liveAnchor.policyRev === settings.policyRev
        ? this.liveAnchor.anchor
        : null

    if (reusable) {
      await this.startNextMessagePrediction(reusable, 'manual')
      return
    }

    // Request a manual-only latest_completed anchor and track its AbortController in transientAnchorController
    // so blur / session switch / editor replacement / unmount aborts it immediately.
    this.generation += 1
    const gen = this.generation
    this.clearDebounceTimer()
    this.abortTransientAnchorRequest()
    this.abortPredictionGuard()

    const anchorAbort = new AbortController()
    this.transientAnchorController = anchorAbort
    const turnReq = {
      sessionId: env.sessionId,
      viewId: this.viewId,
      phase: 'latest_completed' as const,
    }
    const turnRes = await this.api.requestTurn(turnReq, anchorAbort.signal)
    if (this.transientAnchorController === anchorAbort) this.transientAnchorController = null
    if (this.disposed || gen !== this.generation || anchorAbort.signal.aborted) return

    if (!turnRes.ok) {
      if (turnRes.failure?.code === 'stale') {
        void this.store.refreshSettings(true)
      } else if (turnRes.failure) {
        this.handleFailure(turnRes.failure, env.sessionId)
      }
      return
    }

    const freshEnv = this.getEnv()
    const freshSettings = this.store.getSnapshot().settings
    if (
      !freshSettings ||
      freshSettings.policyRev !== turnRes.data.policyRev ||
      freshEnv.sessionId !== env.sessionId ||
      freshEnv.running ||
      !this.isNextMessagePolicyEligible(freshSettings.config) ||
      !this.isInputEligibleForEmptyNextMessage(freshEnv) ||
      !freshEnv.isEditorFocused() ||
      !this.isSelectionAtEnd(freshEnv)
    ) {
      return
    }

    await this.startNextMessagePrediction(turnRes.data, 'manual')
  }

  private async startDraftPrediction(trigger: 'pause' | 'manual'): Promise<void> {
    if (this.disposed) return
    const env = this.getEnv()
    const settings = this.store.getSnapshot().settings
    if (
      !settings ||
      !this.isDraftPolicyEligible(settings.config) ||
      !this.isInputEligibleForDraftContinuation(env) ||
      !/\S/u.test(env.draft)
    ) {
      return
    }
    if (trigger === 'pause' && countEffectiveGraphemes(env.draft) < LIMITS.minDraftChars) {
      return
    }

    let initialSpan: TokenSpan
    try {
      initialSpan = env.inputActions.captureInsertion()
    } catch {
      return
    }
    if (initialSpan.draftRev !== env.draftRev || initialSpan.start !== initialSpan.end) {
      return
    }

    const initialEditor = env.getEditorIdentity()
    if (!initialEditor) return

    const initialDraft = env.draft
    const initialDraftRev = env.draftRev
    const initialPolicyRev = settings.policyRev
    const initialSessionId = env.sessionId

    this.generation += 1
    const gen = this.generation
    this.clearDebounceTimer()
    this.abortTransientAnchorRequest()
    this.pendingSelfInsert = null
    this.abortPredictionGuard()

    const anchorAbort = new AbortController()
    this.transientAnchorController = anchorAbort
    const turnRes = await this.api.requestTurn(
      { sessionId: initialSessionId, viewId: this.viewId, phase: 'idle' },
      anchorAbort.signal,
    )
    if (this.transientAnchorController === anchorAbort) this.transientAnchorController = null
    if (this.disposed || gen !== this.generation || anchorAbort.signal.aborted) return

    if (!turnRes.ok) {
      if (turnRes.failure?.code === 'stale') {
        void this.store.refreshSettings(true)
      } else if (turnRes.failure) {
        this.handleFailure(turnRes.failure, initialSessionId)
      } else {
        this.invalidate('Idle', false)
      }
      return
    }

    // Re-verify policyRev, raw draft, original span, editor identity, and generation after /turn(idle).
    const freshEnv = this.getEnv()
    const freshSettings = this.store.getSnapshot().settings
    if (!freshSettings || freshSettings.policyRev !== turnRes.data.policyRev) {
      void this.store.refreshSettings(true)
      this.invalidate('Idle', false)
      return
    }
    if (
      freshSettings.policyRev !== initialPolicyRev ||
      !this.isDraftPolicyEligible(freshSettings.config) ||
      freshEnv.sessionId !== initialSessionId ||
      freshEnv.draft !== initialDraft ||
      freshEnv.draftRev !== initialDraftRev ||
      !freshEnv.isSameEditor(initialEditor) ||
      !this.isInputEligibleForDraftContinuation(freshEnv)
    ) {
      this.invalidate('Idle', false)
      return
    }

    let verifiedSpan: TokenSpan
    try {
      verifiedSpan = freshEnv.inputActions.captureInsertion()
    } catch {
      this.invalidate('Idle', false)
      return
    }
    if (!sameSpan(verifiedSpan, initialSpan)) {
      this.invalidate('Idle', false)
      return
    }

    this.lastRequestedDraftNorm = normalizeDraftForComparison(initialDraft)

    const controller = new AbortController()
    const key: RequestKey = {
      requestId: createRequestId(),
      viewId: this.viewId,
      sessionId: turnRes.data.sessionId,
      turnId: turnRes.data.turnId,
      policyRev: turnRes.data.policyRev,
      draftRev: initialDraftRev,
    }
    const guard: PredictionGuard = {
      ...key,
      originalSpan: verifiedSpan,
      draftSnapshot: initialDraft,
      controller,
    }

    this.guardEditor = initialEditor
    this.guardMode = 'draft_continuation'
    this.prediction = { state: 'Requesting', guard }
    this.emit()

    const isStillCurrent = (): boolean => {
      if (this.disposed || gen !== this.generation || controller.signal.aborted) return false
      const curEnv = this.getEnv()
      const curSettings = this.store.getSnapshot().settings
      if (
        !curSettings ||
        curSettings.policyRev !== guard.policyRev ||
        !this.isDraftPolicyEligible(curSettings.config)
      ) {
        return false
      }
      return (
        curEnv.sessionId === guard.sessionId &&
        curEnv.draft === guard.draftSnapshot &&
        curEnv.draftRev === guard.draftRev &&
        this.isInputEligibleForDraftContinuation(curEnv) &&
        curEnv.isSameEditor(this.guardEditor)
      )
    }

    const res = await this.api.predictDraftContinuation(
      key,
      trigger,
      initialDraft,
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
          this.prediction = {
            state: 'Streaming',
            guard,
            preview: {
              ...this.prediction.preview,
              candidates: [
                ...this.prediction.preview.candidates,
                { index: candidate.index, text: candidate.text },
              ],
            },
          }
          this.emit()
        }
      },
      controller.signal,
    )

    this.finalizePredictionStream(res, gen, guard, controller, isStillCurrent)
  }

  private async startNextMessagePrediction(
    anchor: TurnAnchor,
    trigger: 'completed' | 'manual',
  ): Promise<void> {
    if (this.disposed) return
    const env = this.getEnv()
    const settings = this.store.getSnapshot().settings
    if (
      !settings ||
      settings.policyRev !== anchor.policyRev ||
      !this.isNextMessagePolicyEligible(settings.config)
    ) {
      return
    }
    if (
      env.sessionId !== anchor.sessionId ||
      env.running ||
      !this.isInputEligibleForEmptyNextMessage(env) ||
      !env.isEditorFocused() ||
      !this.isSelectionAtEnd(env)
    ) {
      return
    }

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
    this.clearDebounceTimer()
    this.abortTransientAnchorRequest()
    this.pendingSelfInsert = null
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
    this.guardMode = 'next_message'
    this.prediction = { state: 'Requesting', guard }
    this.emit()

    const isStillCurrent = (): boolean => {
      if (this.disposed || gen !== this.generation || controller.signal.aborted) return false
      const curEnv = this.getEnv()
      const curSettings = this.store.getSnapshot().settings
      if (
        !curSettings ||
        curSettings.policyRev !== guard.policyRev ||
        !this.isNextMessagePolicyEligible(curSettings.config)
      ) {
        return false
      }
      return (
        curEnv.sessionId === guard.sessionId &&
        !curEnv.running &&
        curEnv.draft === guard.draftSnapshot &&
        curEnv.draftRev === guard.draftRev &&
        this.isInputEligibleForEmptyNextMessage(curEnv) &&
        curEnv.isSameEditor(this.guardEditor) &&
        curEnv.isEditorFocused() &&
        this.isSelectionAtEnd(curEnv)
      )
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
          this.prediction = {
            state: 'Streaming',
            guard,
            preview: {
              ...this.prediction.preview,
              candidates: [
                ...this.prediction.preview.candidates,
                { index: candidate.index, text: candidate.text },
              ],
            },
          }
          this.emit()
        }
      },
      controller.signal,
    )

    this.finalizePredictionStream(res, gen, guard, controller, isStillCurrent)
  }

  private finalizePredictionStream(
    res: Awaited<ReturnType<NextCueClientApi['predictNextMessage']>>,
    gen: number,
    guard: PredictionGuard,
    controller: AbortController,
    isStillCurrent: () => boolean,
  ): void {
    if (this.disposed || gen !== this.generation) return

    if (!res.ok) {
      if (res.aborted || controller.signal.aborted) {
        this.invalidate('Idle', false)
        return
      }
      if (res.failure) {
        this.handleFailure(res.failure, guard.sessionId)
      } else {
        this.invalidate('Idle', false)
      }
      return
    }

    const streamResult = res.result
    if (streamResult.kind === 'aborted' || streamResult.kind === 'none') {
      this.invalidate('Idle', false)
      return
    }
    if (streamResult.kind === 'error') {
      this.handleFailure(streamResult.failure, guard.sessionId)
      return
    }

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
    this.clearDebounceTimer()
    this.abortTransientAnchorRequest()
    this.pendingSelfInsert = null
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

    // Silent non-blocking exit for 400 invalid / 403 forbidden / unavailable / timeout / invalid_stream.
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
      this.prediction.state === 'Debouncing' ||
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

  private verifyAcceptanceGuard(guard: PredictionGuard): { env: OverlayEnvironment; span: TokenSpan } | null {
    const env = this.getEnv()
    const settings = this.store.getSnapshot().settings
    if (
      !settings ||
      settings.policyRev !== guard.policyRev ||
      !this.isModePolicyEligible(settings.config, this.guardMode) ||
      env.sessionId !== guard.sessionId ||
      env.running ||
      env.draft !== guard.draftSnapshot ||
      env.draftRev !== guard.draftRev ||
      env.phase !== 'plain' ||
      env.hasClaim ||
      !this.hasNoOccurrences(env) ||
      !env.isEditorEditable() ||
      !env.isSameEditor(this.guardEditor) ||
      !env.isEditorFocused() ||
      !this.isSelectionAtEnd(env) ||
      env.isImeActive() ||
      env.isMenuOpenOrUnknown()
    ) {
      return null
    }

    let currentSpan: TokenSpan
    try {
      currentSpan = env.inputActions.captureInsertion()
    } catch {
      return null
    }
    if (!sameSpan(currentSpan, guard.originalSpan)) {
      return null
    }
    return { env, span: guard.originalSpan }
  }

  /**
   * Partial acceptance (Ctrl+→ / macOS Option+→, 01 §3.3):
   * 1. Re-verify editor, focus, collapsed end selection, originalSpan & draftRev.
   * 2. Extract next semantic chunk via shared extractNextChunk(remaining).
   * 3. Synchronously abort in-flight stream, discard other candidates, preserve original wire index
   *    and cumulative UTF-16 offset, and arm pendingSelfInsert.
   * 4. Call ONLY inputActions.insertText(chunk, originalSpan); on false, abort to Idle immediately.
   * 5. Upon matching (expectedDraft, draftRev > baseDraftRev), swallow debounce and atomically rebind
   *    remaining text as a single-candidate Ready preview on the same frame.
   */
  acceptPartial(): boolean {
    const active = this.getActivePreview()
    if (!active) return false
    const { guard, preview } = active
    const selected = preview.candidates.find(c => c.index === preview.selectedIndex)
    if (!selected) {
      this.invalidate('Idle', false)
      return false
    }

    const verified = this.verifyAcceptanceGuard(guard)
    if (!verified) {
      this.invalidate('Idle', false)
      return false
    }

    const remaining = selected.text.slice(preview.consumed)
    const chunk = extractNextChunk(remaining, verified.env.locale ?? 'zh-CN')
    if (!chunk) {
      this.invalidate('Idle', false)
      return false
    }

    const newConsumed = preview.consumed + chunk.length
    const expectedDraft = guard.draftSnapshot + chunk
    const hasRemainder = newConsumed < selected.text.length
    const editorIdentity = this.guardEditor
    const mode = this.guardMode

    // Synchronously abort old stream and arm pendingSelfInsert BEFORE calling insertText.
    this.generation += 1
    this.clearDebounceTimer()
    this.abortTransientAnchorRequest()
    guard.controller.abort()

    const pending: PendingSelfInsert = {
      kind: 'partial',
      expectedDraft,
      baseDraftRev: guard.draftRev,
      newConsumed,
      selectedCandidate: { index: selected.index, text: selected.text },
      requestKey: {
        requestId: guard.requestId,
        viewId: guard.viewId,
        sessionId: guard.sessionId,
        turnId: guard.turnId,
        policyRev: guard.policyRev,
        draftRev: guard.draftRev,
      },
      editorIdentity,
      hasRemainder,
      mode,
    }
    this.pendingSelfInsert = pending
    this.lastObservedDraft = guard.draftSnapshot
    this.lastObservedDraftRev = guard.draftRev

    if (!hasRemainder) {
      this.guardEditor = null
      this.prediction = { state: 'Idle' }
      this.statusNotice = null
      this.emit()
    }

    let inserted = false
    try {
      inserted = verified.env.inputActions.insertText(chunk, verified.span) === true
    } catch {
      inserted = false
    }

    if (!inserted) {
      this.invalidate('Idle', false)
      return false
    }

    // If the host input store synchronously updated getEnv() during insertText, rebind right away.
    const postEnv = this.getEnv()
    if (
      this.pendingSelfInsert === pending &&
      postEnv.draft === pending.expectedDraft &&
      postEnv.draftRev > pending.baseDraftRev
    ) {
      this.completePendingSelfInsert(pending, postEnv)
    }

    return true
  }

  /**
   * Tab full acceptance: strictly re-verify same editor, focus, collapsed end selection,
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

    const verified = this.verifyAcceptanceGuard(guard)
    if (!verified) {
      this.invalidate('Idle', false)
      return false
    }

    const textToInsert = selected.text.slice(preview.consumed)
    if (!textToInsert) {
      this.invalidate('Idle', false)
      return false
    }

    const expectedDraft = guard.draftSnapshot + textToInsert
    const editorIdentity = this.guardEditor
    const mode = this.guardMode

    // Abort in-flight stream synchronously before inserting so late frames cannot revive preview.
    this.invalidate('Idle', true)

    // Arm swallow-only pendingSelfInsert so accepting full text doesn't immediately re-trigger 800ms debounce.
    const pending: PendingSelfInsert = {
      kind: 'full',
      expectedDraft,
      baseDraftRev: guard.draftRev,
      newConsumed: selected.text.length,
      selectedCandidate: { index: selected.index, text: selected.text },
      requestKey: {
        requestId: guard.requestId,
        viewId: guard.viewId,
        sessionId: guard.sessionId,
        turnId: guard.turnId,
        policyRev: guard.policyRev,
        draftRev: guard.draftRev,
      },
      editorIdentity,
      hasRemainder: false,
      mode,
    }
    this.pendingSelfInsert = pending
    this.lastObservedDraft = guard.draftSnapshot
    this.lastObservedDraftRev = guard.draftRev

    let inserted = false
    try {
      inserted = verified.env.inputActions.insertText(textToInsert, verified.span) === true
    } catch {
      inserted = false
    }

    if (!inserted) {
      this.pendingSelfInsert = null
      return false
    }

    const postEnv = this.getEnv()
    if (
      this.pendingSelfInsert === pending &&
      postEnv.draft === pending.expectedDraft &&
      postEnv.draftRev > pending.baseDraftRev
    ) {
      this.completePendingSelfInsert(pending, postEnv)
    }

    return true
  }

  dispose(): void {
    this.disposed = true
    this.abortRunningAnchorRequest()
    this.invalidate('Idle', true)
    this.liveAnchor = null
    this.listeners.clear()
  }
}
