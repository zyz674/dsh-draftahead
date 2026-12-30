// Client plugin-scoped runtime store: settings cache, cross-view invalidation,
// lastActiveSessionId tracking, serialized settings writes, and notice dedupe.
import type {
  ApiFailure,
  LineConfig,
  ModelRef,
  DraftAheadConfig,
  RouteFailureCode,
  SettingsSnapshot,
} from '../shared/contracts.ts'
import { waitForRetry, type ApiResult, type DraftAheadClientApi } from './api.ts'

export type WriteOutcome =
  | { readonly ok: true; readonly snapshot: SettingsSnapshot; readonly recoveredFromReload?: boolean }
  | { readonly ok: false; readonly stale?: boolean; readonly failure: ApiFailure | null }

export type OnboardingOutcome =
  | { readonly ok: true; readonly snapshot: SettingsSnapshot; readonly enabledLine: boolean }
  | { readonly ok: false; readonly stale?: boolean; readonly failure: ApiFailure | null }

export type ClientStoreSnapshot = {
  readonly settings: SettingsSnapshot | null
  readonly loading: boolean
  readonly error: ApiFailure | 'host_error' | null
  readonly settingsRevision: number
  readonly lastActiveSessionId: string | null
}

function lineMatches(actual: LineConfig, expected: LineConfig): boolean {
  return (
    actual.enabled === expected.enabled &&
    actual.nextMessage === expected.nextMessage &&
    actual.draftContinuation === expected.draftContinuation &&
    actual.debounceMs === expected.debounceMs &&
    actual.maxCandidates === expected.maxCandidates &&
    actual.performance === expected.performance &&
    JSON.stringify(actual.route) === JSON.stringify(expected.route)
  )
}

function routeNoticeKey(sessionId: string, code: RouteFailureCode, route: ModelRef): string {
  return JSON.stringify([sessionId, code, route.provider, route.model])
}

export class DraftAheadClientStore {
  private readonly api: DraftAheadClientApi
  private settings: SettingsSnapshot | null = null
  private loading = false
  private error: ApiFailure | 'host_error' | null = null
  private settingsRevision = 0
  private readonly activeOverlays = new Map<string, string>() // viewId -> sessionId
  private lastActiveSessionId: string | null = null
  private readonly shownRouteNotices = new Set<string>()
  private readonly shownBudgetNotices = new Set<string>()
  private readonly listeners = new Set<() => void>()
  private readonly invalidationListeners = new Set<() => void>()
  private pendingRead: Promise<ApiResult<SettingsSnapshot>> | null = null
  private readController: AbortController | null = null
  private readonly lifetime = new AbortController()
  private disposed = false
  private snapshotCache: ClientStoreSnapshot

  constructor(api: DraftAheadClientApi) {
    this.api = api
    this.snapshotCache = this.buildSnapshot()
  }

  private buildSnapshot(): ClientStoreSnapshot {
    return {
      settings: this.settings,
      loading: this.loading,
      error: this.error,
      settingsRevision: this.settingsRevision,
      lastActiveSessionId: this.lastActiveSessionId,
    }
  }

  private emit(): void {
    this.snapshotCache = this.buildSnapshot()
    for (const listener of [...this.listeners]) {
      try {
        listener()
      } catch {
        // Isolate subscriber errors.
      }
    }
  }

  private broadcastInvalidation(): void {
    this.settingsRevision += 1
    this.snapshotCache = this.buildSnapshot()
    for (const listener of [...this.invalidationListeners]) {
      try {
        listener()
      } catch {
        // Isolate subscriber errors.
      }
    }
  }

  getSnapshot = (): ClientStoreSnapshot => this.snapshotCache

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  onInvalidate(listener: () => void): () => void {
    this.invalidationListeners.add(listener)
    return () => {
      this.invalidationListeners.delete(listener)
    }
  }

  registerOverlay(viewId: string, sessionId: string): () => void {
    if (this.disposed) return () => {}
    this.activeOverlays.set(viewId, sessionId)
    this.lastActiveSessionId = sessionId
    this.emit()
    return () => {
      this.activeOverlays.delete(viewId)
      if (this.lastActiveSessionId === sessionId) {
        let next: string | null = null
        for (const sid of this.activeOverlays.values()) next = sid
        this.lastActiveSessionId = next
      }
      if (!this.disposed) this.emit()
    }
  }

  markOverlayActive(viewId: string, sessionId: string): void {
    if (this.disposed) return
    this.activeOverlays.delete(viewId)
    this.activeOverlays.set(viewId, sessionId)
    if (this.lastActiveSessionId !== sessionId) {
      this.lastActiveSessionId = sessionId
      this.emit()
    }
  }

  /** Suppress new notices on saturation rather than repeating an evicted one. */
  claimRouteNotice(sessionId: string, code: RouteFailureCode, route: ModelRef): boolean {
    const key = routeNoticeKey(sessionId, code, route)
    if (this.shownRouteNotices.has(key) || this.shownRouteNotices.size >= 256) return false
    this.shownRouteNotices.add(key)
    return true
  }

  resetRouteNotices(): void {
    this.shownRouteNotices.clear()
  }

  /** Returns true at most once per session until budget changes or pause clears. */
  claimBudgetNotice(sessionId: string): boolean {
    if (this.shownBudgetNotices.has(sessionId) || this.shownBudgetNotices.size >= 256) return false
    this.shownBudgetNotices.add(sessionId)
    return true
  }

  resetBudgetNotices(): void {
    this.shownBudgetNotices.clear()
  }

  /** Synchronize a rotated policyRev returned by /memory mutations so follow-up writes stay current. */
  syncPolicyRev(nextPolicyRev: string): void {
    if (this.disposed || !this.settings || this.settings.policyRev === nextPolicyRev) return
    this.cancelRead()
    this.settings = {
      ...this.settings,
      policyRev: nextPolicyRev,
    }
    this.broadcastInvalidation()
    this.emit()
  }

  private cancelRead(): void {
    this.readController?.abort()
    this.readController = null
    this.pendingRead = null
    this.loading = false
  }

  async refreshSettings(force = false): Promise<ApiResult<SettingsSnapshot>> {
    if (this.disposed) return { ok: false, status: 0, failure: null, aborted: true }
    if (!force && this.pendingRead) return this.pendingRead

    this.cancelRead()
    const controller = new AbortController()
    this.readController = controller
    this.loading = true
    const run = this.api.readSettings(controller.signal).then(result => {
      if (controller.signal.aborted) return { ok: false, status: 0, failure: null, aborted: true } as const
      this.pendingRead = null
      this.readController = null
      this.loading = false
      if (result.ok) {
        const changed = this.settings?.policyRev !== result.data.policyRev
        const budgetChanged =
          JSON.stringify(this.settings?.config.local.budget ?? null) !==
          JSON.stringify(result.data.config.local.budget ?? null)
        // Focus revalidation with the same policy must not reset an unsaved settings form.
        if (changed || this.settings?.canEditLine !== result.data.canEditLine) this.settings = result.data
        this.error = null
        if (budgetChanged) {
          this.resetBudgetNotices()
        }
        if (changed) {
          this.broadcastInvalidation()
        }
      } else {
        this.error = result.failure ?? 'host_error'
      }
      this.emit()
      return result
    })

    this.pendingRead = run
    this.emit()
    return run
  }

  async writeSection<K extends keyof DraftAheadConfig>(
    section: K,
    value: DraftAheadConfig[K],
    policyRev?: string,
  ): Promise<WriteOutcome> {
    if (this.disposed) return { ok: false, failure: null }

    const rev = policyRev ?? this.settings?.policyRev
    if (!rev) {
      const read = await this.refreshSettings(true)
      if (!read.ok) return { ok: false, failure: read.failure }
      return this.writeSection(section, value, read.data.policyRev)
    }

    const prevBudget = JSON.stringify(this.settings?.config.local.budget ?? null)
    const result = await this.api.writeSettings({
      op: 'write',
      policyRev: rev,
      section,
      value,
    } as Extract<Parameters<DraftAheadClientApi['writeSettings']>[0], { op: 'write' }>, this.lifetime.signal)

    if (this.disposed) return { ok: false, failure: null }

    if (result.ok) {
      this.cancelRead()
      this.settings = result.data
      this.error = null
      this.resetRouteNotices()
      if (section === 'local' && prevBudget !== JSON.stringify(result.data.config.local.budget ?? null)) {
        this.resetBudgetNotices()
      }
      this.broadcastInvalidation()
      this.emit()
      return { ok: true, snapshot: result.data }
    }

    // Handle 409 stale (including Host Loader reload triggered by configEditor.edit for `line`).
    if (result.failure?.code === 'stale') {
      const refreshed = await this.rereadAfterReload()
      if (refreshed.ok) {
        if (section === 'line' && lineMatches(refreshed.data.config.line, value as LineConfig)) {
          this.resetRouteNotices()
          return { ok: true, snapshot: refreshed.data, recoveredFromReload: true }
        }
        return { ok: false, stale: true, failure: result.failure }
      }
      return { ok: false, stale: true, failure: result.failure }
    }

    return { ok: false, failure: result.failure }
  }

  private async rereadAfterReload(): Promise<ApiResult<SettingsSnapshot>> {
    // A Cordis Loader reload can briefly return 503 unavailable while the scope remounts.
    let attempt = await this.refreshSettings(true)
    if (!attempt.ok && (attempt.status === 503 || attempt.status === 404)) {
      await waitForRetry(150, this.lifetime.signal)
      if (!this.disposed) {
        attempt = await this.refreshSettings(true)
      }
    }
    return attempt
  }

  /**
   * Serialized one-click onboarding:
   * 1. Write `privacy` adding `provider` to `authorizedProviders` -> obtains fresh `policyRev`.
   * 2. If `canEditLine` and `!line.enabled`, write `line` with `enabled: true` using the new `policyRev`.
   */
  async enableAndAuthorizeProvider(provider: string): Promise<OnboardingOutcome> {
    if (this.disposed) return { ok: false, failure: null }

    let current = this.settings
    if (!current) {
      const read = await this.refreshSettings(true)
      if (!read.ok) return { ok: false, failure: read.failure }
      current = read.data
    }

    let snapshot = current
    if (!snapshot.config.privacy.authorizedProviders.includes(provider)) {
      const nextPrivacy: DraftAheadConfig['privacy'] = {
        ...snapshot.config.privacy,
        authorizedProviders: [...snapshot.config.privacy.authorizedProviders, provider],
      }
      const privRes = await this.writeSection('privacy', nextPrivacy, snapshot.policyRev)
      if (!privRes.ok) {
        return { ok: false, failure: privRes.failure, ...(privRes.stale ? { stale: true } : {}) }
      }
      snapshot = privRes.snapshot
    }

    if (!snapshot.canEditLine) {
      return { ok: true, snapshot, enabledLine: snapshot.config.line.enabled }
    }

    if (!snapshot.config.line.enabled) {
      const nextLine: LineConfig = {
        ...snapshot.config.line,
        enabled: true,
      }
      const lineRes = await this.writeSection('line', nextLine, snapshot.policyRev)
      if (!lineRes.ok) {
        return { ok: false, failure: lineRes.failure, ...(lineRes.stale ? { stale: true } : {}) }
      }
      snapshot = lineRes.snapshot
    }

    return { ok: true, snapshot, enabledLine: snapshot.config.line.enabled }
  }

  dispose(): void {
    this.disposed = true
    this.lifetime.abort()
    this.cancelRead()
    this.settings = null
    this.activeOverlays.clear()
    this.lastActiveSessionId = null
    this.snapshotCache = this.buildSnapshot()
    this.shownRouteNotices.clear()
    this.shownBudgetNotices.clear()
    this.broadcastInvalidation()
    this.listeners.clear()
    this.invalidationListeners.clear()
  }
}
