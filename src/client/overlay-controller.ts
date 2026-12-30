// Phases 1–4 overlay controller: next-message edge/manual prediction, 800ms debounced draft
// continuation, pendingSelfInsert partial acceptance, per-group FIFO /feedback queue,
// and sticky BudgetPaused state with /stats auto-recovery.
import { countEffectiveGraphemes, extractNextChunk } from '../shared/chunker.ts'
import { LIMITS } from '../shared/constants.ts'
import type {
  ApiFailure,
  FeedbackRequest,
  ModelRef,
  DraftAheadConfig,
  PredictionGuard,
  PredictionState,
  Preview,
  RequestKey,
  RouteFailureCode,
  TurnAnchor,
} from '../shared/contracts.ts'
import type { DraftAheadClientApi } from './api.ts'
import type { SafeInputActions, TokenSpan } from './dsh.ts'
import { isRouteFailure } from './guards.ts'
import type { DraftAheadClientStore } from './store.ts'

export type RouteStatusNotice = {
  readonly code: RouteFailureCode
  readonly route: ModelRef
}

export type BudgetStatusNotice = {
  readonly code: 'budget_paused'
}

export type OverlayStatusNotice = RouteStatusNotice | BudgetStatusNotice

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
  readonly statusNotice: OverlayStatusNotice | null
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

type FeedbackGroup = {
  readonly originKey: RequestKey
  shownSent: boolean
  shownRecorded: Promise<boolean> | null
  terminalSent: boolean
  queue: Promise<void>
}

const BUDGET_DATE_CHECK_INTERVAL_MS = 60_000

function createViewId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `draftahead-view-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function createRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `draftahead-req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function sameSpan(a: TokenSpan, b: TokenSpan): boolean {
  return a.start === b.start && a.end === b.end && a.draftRev === b.draftRev
}

function localDateKey(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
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
  private readonly api: DraftAheadClientApi
  private readonly store: DraftAheadClientStore
  private readonly getEnv: () => OverlayEnvironment
  private readonly getNow: () => Date
  private readonly listeners = new Set<() => void>()

  private prediction: PredictionState = { state: 'Idle' }
  private statusNotice: OverlayStatusNotice | null = null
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

  // Phase 3/4 per-group FIFO /feedback queue (strictly decoupled from prediction stream AbortController)
  private activeFeedbackGroup: FeedbackGroup | null = null
  private compositionPendingIgnore: { readonly group: FeedbackGroup; readonly index: 0 | 1 | 2 } | null = null

  // Phase 4 BudgetPaused recovery state
  private budgetPausedLocalDate: string | null = null
  private budgetDateTimer: ReturnType<typeof setInterval> | null = null
  private budgetRecheckInFlight: Promise<boolean> | null = null
  private auxiliary = new AbortController()

  private disposed = false

  private snapshotCache: OverlayControllerSnapshot = {
    prediction: this.prediction,
    statusNotice: this.statusNotice,
  }

  constructor(
    api: DraftAheadClientApi,
    store: DraftAheadClientStore,
    getEnv: () => OverlayEnvironment,
    viewId?: string,
    getNow?: () => Date,
  ) {
    this.api = api
    this.store = store
    this.getEnv = getEnv
    this.viewId = viewId ?? createViewId()
    this.getNow = getNow ?? (() => new Date())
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

  /** Wait for any queued async /feedback requests in the current group (useful in deterministic tests). */
  whenFeedbackIdle(): Promise<void> {
    return this.activeFeedbackGroup?.queue ?? Promise.resolve()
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

  private isNextMessagePolicyEligible(config: DraftAheadConfig | undefined): boolean {
    return !!(
      config &&
      config.line.enabled &&
      config.line.nextMessage &&
      config.privacy.permissions.sessionContext
    )
  }

  private isDraftPolicyEligible(config: DraftAheadConfig | undefined): boolean {
    return !!(
      config &&
      config.line.enabled &&
      config.line.draftContinuation &&
      config.privacy.permissions.draft &&
      config.privacy.permissions.sessionContext
    )
  }

  private isModePolicyEligible(config: DraftAheadConfig | undefined, mode: PredictionOriginMode): boolean {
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

  private clearBudgetDateTimer(): void {
    if (this.budgetDateTimer !== null) {
      clearInterval(this.budgetDateTimer)
      this.budgetDateTimer = null
    }
  }

  private armBudgetDateTimer(): void {
    this.clearBudgetDateTimer()
    if (this.disposed) return
    this.budgetDateTimer = setInterval(() => {
      if (this.disposed || this.prediction.state !== 'BudgetPaused') {
        this.clearBudgetDateTimer()
        return
      }
      this.checkBudgetDateRollover()
    }, BUDGET_DATE_CHECK_INTERVAL_MS)
  }

  private checkBudgetDateRollover(): void {
    if (this.disposed || this.prediction.state !== 'BudgetPaused') return
    if (this.budgetPausedLocalDate !== null && localDateKey(this.getNow()) !== this.budgetPausedLocalDate) {
      void this.recheckBudgetRecovery()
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

  private createFeedbackGroup(originKey: RequestKey): FeedbackGroup {
    const group: FeedbackGroup = {
      originKey: {
        requestId: originKey.requestId,
        viewId: originKey.viewId,
        sessionId: originKey.sessionId,
        turnId: originKey.turnId,
        policyRev: originKey.policyRev,
        draftRev: originKey.draftRev,
      },
      shownSent: false,
      shownRecorded: null,
      terminalSent: false,
      queue: Promise.resolve(),
    }
    this.activeFeedbackGroup = group
    this.compositionPendingIgnore = null
    return group
  }

  private getFeedbackGroupFor(requestId: string): FeedbackGroup | null {
    return this.activeFeedbackGroup && this.activeFeedbackGroup.originKey.requestId === requestId
      ? this.activeFeedbackGroup
      : null
  }

  /**
   * Called strictly when a preview group is actually painted on screen (not merely streamed or Safe-Hidden).
   * Reports action='shown' at most once per requestId using an independent request.
   */
  markPreviewShown(requestId: string, index: 0 | 1 | 2): boolean {
    if (this.disposed) return false
    const active = this.getActivePreview()
    if (!active || active.guard.requestId !== requestId) return false
    if (!active.preview.candidates.some(c => c.index === index)) return false

    const group = this.getFeedbackGroupFor(requestId)
    if (!group || group.shownSent) return false
    group.shownSent = true

    const payload: FeedbackRequest = {
      ...group.originKey,
      index,
      action: 'shown',
    }
    const recordedPromise = this.api
      .feedback(payload, this.auxiliary.signal)
      .then(res => Boolean(res.ok && res.data.recorded), () => false)
    group.shownRecorded = recordedPromise
    group.queue = group.queue.then(() => recordedPromise.then(() => {}))
    return true
  }

  private enqueueFollowupFeedback(
    group: FeedbackGroup | null,
    index: 0 | 1 | 2,
    action: 'accept' | 'partial' | 'dismiss' | 'ignore',
  ): void {
    if (!group || !group.shownSent || !group.shownRecorded || group.terminalSent) return
    group.terminalSent = true
    const payload: FeedbackRequest = {
      ...group.originKey,
      index,
      action,
    }
    const shownRecorded = group.shownRecorded
    const { signal } = this.auxiliary
    group.queue = group.queue.then(async () => {
      const recorded = await shownRecorded
      if (!recorded || signal.aborted) return
      await this.api.feedback(payload, signal).catch(() => {})
    })
  }

  /**
   * Invalidate active prediction/debounce. Preserves sticky BudgetPaused until Host /stats confirms recovery.
   */
  invalidate(nextState: 'Idle' | 'Dismissed' = 'Idle', clearNotice = false): void {
    this.generation += 1
    this.clearDebounceTimer()
    this.abortTransientAnchorRequest()
    this.pendingSelfInsert = null
    this.compositionPendingIgnore = null
    this.abortPredictionGuard()

    if (this.prediction.state === 'BudgetPaused') {
      const noticeChanged = clearNotice && this.statusNotice !== null
      if (clearNotice) this.statusNotice = null
      if (noticeChanged) this.emit()
      return
    }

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
    this.auxiliary.abort()
    this.auxiliary = new AbortController()
    this.budgetRecheckInFlight = null
    this.abortRunningAnchorRequest()
    this.liveAnchor = null
    this.lastRequestedDraftNorm = null
    const config = this.store.getSnapshot().settings?.config
    if (this.prediction.state === 'BudgetPaused' && (!config?.line.enabled || !config.privacy.permissions.sessionContext)) {
      this.clearBudgetDateTimer()
      this.budgetPausedLocalDate = null
      this.prediction = { state: 'Idle' }
      this.statusNotice = null
      this.emit()
      return
    }
    if (this.prediction.state === 'BudgetPaused') {
      this.invalidate('Idle', false)
      void this.recheckBudgetRecovery()
      return
    }
    this.invalidate('Idle', true)
  }

  handleEditorReplaced(): void {
    this.invalidate('Idle', false)
  }

  handleSessionChanged(): void {
    this.auxiliary.abort()
    this.auxiliary = new AbortController()
    this.budgetRecheckInFlight = null
    this.abortRunningAnchorRequest()
    this.liveAnchor = null
    this.hasObservedInitialRunning = false
    this.prevRunning = false
    this.runningEdgeEpoch += 1
    this.lastRequestedDraftNorm = null
    this.lastObservedDraft = null
    this.lastObservedDraftRev = -1
    this.invalidate('Idle', true)
    this.checkBudgetDateRollover()
  }

  handleBlur(): void {
    // Blur NEVER counts as 'ignore'.
    this.invalidate('Idle', false)
  }

  handleCompositionStart(): void {
    const active = this.getActivePreview()
    let pendingIgnore: { readonly group: FeedbackGroup; readonly index: 0 | 1 | 2 } | null = null
    if (active) {
      const group = this.getFeedbackGroupFor(active.guard.requestId)
      if (group && group.shownSent && !group.terminalSent) {
        pendingIgnore = { group, index: active.preview.selectedIndex }
      }
    }
    this.invalidate('Idle', false)
    this.compositionPendingIgnore = pendingIgnore
  }

  handleCompositionEnd(): void {
    // If IME composition ended without modifying draft (e.g. cancelled with Esc), do not infer 'ignore'.
    this.compositionPendingIgnore = null
  }

  /**
   * Called on explicit user input (beforeinput) in the composer.
   * Reports 'ignore' ONLY if a preview was painted on screen and has not yet been accepted/partial/dismissed.
   */
  handleUserTyping(): void {
    if (this.disposed || this.pendingSelfInsert) return
    const active = this.getActivePreview()
    if (active) {
      const group = this.getFeedbackGroupFor(active.guard.requestId)
      this.enqueueFollowupFeedback(group, active.preview.selectedIndex, 'ignore')
    } else if (this.compositionPendingIgnore) {
      const pending = this.compositionPendingIgnore
      this.compositionPendingIgnore = null
      this.enqueueFollowupFeedback(pending.group, pending.index, 'ignore')
    }
    this.invalidate('Idle', true)
  }

  /**
   * Called when window/tab regains focus or visibility; rechecks /stats if currently BudgetPaused.
   */
  handleWindowFocusOrVisibility(): void {
    if (this.disposed) return
    if (this.prediction.state === 'BudgetPaused') {
      void this.recheckBudgetRecovery()
    }
  }

  /**
   * Re-query POST /stats({ op: 'read' }) and exit BudgetPaused ONLY when neither day nor month is paused.
   * Never replays old prediction requests.
   */
  recheckBudgetRecovery(): Promise<boolean> {
    if (this.disposed || this.prediction.state !== 'BudgetPaused') {
      return Promise.resolve(false)
    }
    if (this.budgetRecheckInFlight) {
      return this.budgetRecheckInFlight
    }
    const run = (async (): Promise<boolean> => {
      const { signal } = this.auxiliary
      const res = await this.api.stats('read', signal)
      if (signal.aborted || this.disposed || this.prediction.state !== 'BudgetPaused') return false
      if (!res.ok) return false
      if (res.data.day.budget !== 'paused' && res.data.month.budget !== 'paused') {
        this.budgetPausedLocalDate = null
        this.clearBudgetDateTimer()
        this.store.resetBudgetNotices()
        this.prediction = { state: 'Idle' }
        if (this.statusNotice?.code === 'budget_paused') {
          this.statusNotice = null
        }
        this.emit()
        return true
      }
      this.budgetPausedLocalDate = localDateKey(this.getNow())
      return false
    })().finally(() => {
      if (this.budgetRecheckInFlight === run) {
        this.budgetRecheckInFlight = null
      }
    })
    this.budgetRecheckInFlight = run
    return run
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
      if (this.prediction.state !== 'Idle' && this.prediction.state !== 'BudgetPaused') {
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

    if (this.prediction.state === 'BudgetPaused') {
      this.lastObservedDraft = env.draft
      this.lastObservedDraftRev = env.draftRev
      this.checkBudgetDateRollover()
      return
    }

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

    // 2. Non-plain, claimed, running, or reference-chip states always clear preview & debounce (never 'ignore').
    if (env.phase !== 'plain' || env.hasClaim || env.running || !this.hasNoOccurrences(env)) {
      this.lastObservedDraft = env.draft
      this.lastObservedDraftRev = env.draftRev
      this.invalidate('Idle', true)
      return
    }

    // 3. Empty box: clear draft comparison state; invalidate if a non-empty or stale guard exists.
    if (env.draft === '') {
      const prevDraft = this.lastObservedDraft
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
          if (
            (this.prediction.state === 'Streaming' || this.prediction.state === 'Ready') &&
            this.prediction.guard.draftSnapshot !== ''
          ) {
            const group = this.getFeedbackGroupFor(this.prediction.guard.requestId)
            this.enqueueFollowupFeedback(group, this.prediction.preview.selectedIndex, 'ignore')
          }
          this.invalidate('Idle', false)
        }
      } else if (this.compositionPendingIgnore && prevDraft !== null && prevDraft !== '') {
        const pending = this.compositionPendingIgnore
        this.compositionPendingIgnore = null
        this.enqueueFollowupFeedback(pending.group, pending.index, 'ignore')
      }
      return
    }

    // 4. Non-empty draft: ignore duplicate notifications for the exact same (draft, draftRev).
    const prevDraft = this.lastObservedDraft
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
        // Explicit user typing of different content while a preview is shown -> report 'ignore'.
        if (
          (this.prediction.state === 'Streaming' || this.prediction.state === 'Ready') &&
          this.prediction.guard.draftSnapshot !== env.draft
        ) {
          const group = this.getFeedbackGroupFor(this.prediction.guard.requestId)
          this.enqueueFollowupFeedback(group, this.prediction.preview.selectedIndex, 'ignore')
        }
        this.invalidate('Idle', true)
      } else if (sameDraftState) {
        return
      }
    } else {
      if (this.compositionPendingIgnore && prevDraft !== env.draft) {
        const pending = this.compositionPendingIgnore
        this.compositionPendingIgnore = null
        this.enqueueFollowupFeedback(pending.group, pending.index, 'ignore')
      }
      if (sameDraftState) {
        return
      }
    }

    // 5. Schedule debounced draft continuation when all gates & thresholds are met.
    this.clearDebounceTimer()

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
      if (this.prediction.state === 'BudgetPaused') return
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

    if (this.transientAnchorController || this.prediction.state === 'Debouncing') {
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

    if (this.prediction.state === 'BudgetPaused') {
      this.hasObservedInitialRunning = true
      this.prevRunning = running
      this.checkBudgetDateRollover()
      return
    }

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
    config: DraftAheadConfig | undefined,
    policyRev: string | undefined,
  ): void {
    this.runningEdgeEpoch += 1
    const epoch = this.runningEdgeEpoch
    this.abortRunningAnchorRequest()
    this.liveAnchor = null
    this.invalidate('Idle', false)

    if (this.prediction.state === 'BudgetPaused') return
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
    if (this.disposed || this.prediction.state === 'BudgetPaused') return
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
    const env = this.getEnv()
    if (this.prediction.state === 'BudgetPaused') {
      this.checkBudgetDateRollover()
      if (this.store.claimBudgetNotice(env.sessionId)) {
        this.statusNotice = { code: 'budget_paused' }
        this.emit()
      }
      return
    }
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
    const editor = env.getEditorIdentity()
    this.invalidate()
    const gen = this.generation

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
      freshSettings.policyRev !== settings.policyRev ||
      freshEnv.draftRev !== env.draftRev ||
      !freshEnv.isSameEditor(editor) ||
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
    if (this.disposed || this.prediction.state === 'BudgetPaused') return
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

    this.invalidate()
    const gen = this.generation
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

    this.createFeedbackGroup(key)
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
    if (this.disposed || this.prediction.state === 'BudgetPaused') return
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
    this.compositionPendingIgnore = null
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

    this.createFeedbackGroup(key)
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
    res: Awaited<ReturnType<DraftAheadClientApi['predictNextMessage']>>,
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
    this.compositionPendingIgnore = null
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
      this.budgetPausedLocalDate = localDateKey(this.getNow())
      this.armBudgetDateTimer()
      if (this.store.claimBudgetNotice(sessionId)) {
        this.statusNotice = { code: 'budget_paused' }
      }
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

  canUsePreview(): boolean {
    const active = this.getActivePreview()
    return !!active && !this.pendingSelfInsert && !!this.verifyAcceptanceGuard(active.guard)
  }

  cycleCandidate(delta: 1 | -1): boolean {
    const active = this.getActivePreview()
    if (!active || active.preview.candidates.length <= 1 || !this.canUsePreview()) return false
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
    if (this.prediction.state === 'Streaming' || this.prediction.state === 'Ready') {
      const group = this.getFeedbackGroupFor(this.prediction.guard.requestId)
      const wireIndex = this.prediction.preview.selectedIndex
      this.enqueueFollowupFeedback(group, wireIndex, 'dismiss')
      this.invalidate('Dismissed', false)
      return true
    }
    if (this.prediction.state === 'Debouncing' || this.prediction.state === 'Requesting') {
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
   * Only reports 'partial' after the first successful insertText; subsequent chunks or remainder
   * completion never re-report 'partial' or change it to 'accept' (partial_accepted wins).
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

    const feedbackGroup = this.getFeedbackGroupFor(guard.requestId)
    const isFirstPartial = preview.consumed === 0
    const newConsumed = preview.consumed + chunk.length
    const expectedDraft = guard.draftSnapshot + chunk
    const hasRemainder = newConsumed < selected.text.length
    const editorIdentity = this.guardEditor
    const mode = this.guardMode

    // Synchronously abort old stream and arm pendingSelfInsert BEFORE calling insertText.
    this.generation += 1
    this.clearDebounceTimer()
    this.abortTransientAnchorRequest()
    this.compositionPendingIgnore = null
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

    // Async non-blocking /feedback('partial') ONLY after insertText succeeded for the first chunk.
    if (isFirstPartial) {
      this.enqueueFollowupFeedback(feedbackGroup, selected.index, 'partial')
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
   * Reports 'accept' ONLY after insertText returns true and ONLY if not already partially accepted.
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

    const feedbackGroup = this.getFeedbackGroupFor(guard.requestId)
    const wasAlreadyPartial = preview.consumed > 0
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

    if (!wasAlreadyPartial) {
      this.enqueueFollowupFeedback(feedbackGroup, selected.index, 'accept')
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
    this.auxiliary.abort()
    this.activeFeedbackGroup = null
    this.lastObservedDraft = null
    this.lastRequestedDraftNorm = null
    this.clearBudgetDateTimer()
    this.abortRunningAnchorRequest()
    this.generation += 1
    this.clearDebounceTimer()
    this.abortTransientAnchorRequest()
    this.pendingSelfInsert = null
    this.compositionPendingIgnore = null
    this.abortPredictionGuard()
    this.prediction = { state: 'Idle' }
    this.statusNotice = null
    this.budgetPausedLocalDate = null
    this.liveAnchor = null
    this.listeners.clear()
    this.emit()
  }
}
