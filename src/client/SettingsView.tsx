// Phase 2 settings.section ('nextcue'): read-only conflict banner, General (draft switches + debounce + candidates),
// Models & Performance (follow/fixed route, 4 presets + custom params, provider grants & same-provider fallback),
// and per-platform Shortcuts (recording, validation, unbind, reset, optional host describeBinding advisory).
import React from './react.ts'
import { ACTIONS, DEFAULT_SHORTCUTS, LIMITS, PLATFORMS } from '../shared/constants.ts'
import type {
  LineConfig,
  ModelChoice,
  NextCueConfig,
  Platform,
  ShortcutAction,
} from '../shared/contracts.ts'
import type { NextCueClientApi } from './api.ts'
import type { PluginConflictMonitor } from './conflicts.ts'
import type {
  LocaleTranslate,
  SettingsSectionStandardProps,
  ShortcutsClientService,
} from './dsh.ts'
import { createFallbackTranslator } from './i18n.ts'
import {
  buildShortcutFromKeyEvent,
  detectPlatform,
  formatShortcutForDisplay,
  validateShortcutBinding,
  type ShortcutAdvisory,
} from './keymap.ts'
import type { NextCueClientStore } from './store.ts'

type BannerState =
  | { readonly kind: 'info'; readonly text: string }
  | { readonly kind: 'error'; readonly text: string }
  | null

type PerformanceMode = LineConfig['performance']

const PERFORMANCE_MODES: readonly PerformanceMode[] = ['fast', 'balanced', 'quality', 'custom']
const CANDIDATE_COUNTS: readonly (1 | 2 | 3)[] = [1, 2, 3]

function uniqueProviders(choices: readonly ModelChoice[], current: ModelChoice | null): string[] {
  const seen = new Set<string>()
  if (current) seen.add(current.provider)
  for (const choice of choices) seen.add(choice.provider)
  return [...seen]
}

function encodeModelChoice(provider: string, model: string): string {
  return JSON.stringify([provider, model])
}

function decodeModelChoice(encoded: string): { provider: string; model: string } | null {
  try {
    const parsed: unknown = JSON.parse(encoded)
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'string' &&
      typeof parsed[1] === 'string' &&
      parsed[0].length > 0 &&
      parsed[1].length > 0
    ) {
      return { provider: parsed[0], model: parsed[1] }
    }
    return null
  } catch {
    return null
  }
}

export function eligibleFallbacksFor(
  target: ModelChoice | null,
  choices: readonly ModelChoice[],
): ModelChoice[] {
  if (!target || target.reasoningOff !== 'unconfirmed') return []
  return choices.filter(
    choice =>
      choice.provider === target.provider &&
      choice.model !== target.model &&
      choice.reasoningOff !== 'unconfirmed',
  )
}

export type SettingsViewServices = {
  readonly conflictMonitor?: PluginConflictMonitor | undefined
  readonly getHostShortcuts?: (() => ShortcutsClientService | undefined) | undefined
}

export function createSettingsView(
  api: NextCueClientApi,
  store: NextCueClientStore,
  fallbackTranslator?: LocaleTranslate,
  services?: SettingsViewServices,
) {
  return function NextCueSettingsView(props: SettingsSectionStandardProps) {
    const t = props.t ?? fallbackTranslator ?? createFallbackTranslator()
    const conflictMonitor = services?.conflictMonitor

    const [storeSnap, setStoreSnap] = React.useState(() => store.getSnapshot())
    const [conflictSnap, setConflictSnap] = React.useState(() =>
      conflictMonitor ? conflictMonitor.getSnapshot() : null,
    )
    const [modelsState, setModelsState] = React.useState<{
      loading: boolean
      current: ModelChoice | null
      choices: ModelChoice[]
      error: boolean
    }>({ loading: true, current: null, choices: [], error: false })
    const [busy, setBusy] = React.useState(false)
    const [banner, setBanner] = React.useState<BannerState>(null)

    // General / Model local form state
    const [debounceInput, setDebounceInput] = React.useState(String(LIMITS.debounceMs))
    const [fixedModelKey, setFixedModelKey] = React.useState('')
    const [selectedFallback, setSelectedFallback] = React.useState('')
    const [customOpen, setCustomOpen] = React.useState(false)
    const [customForm, setCustomForm] = React.useState({
      inputTokens: '3500',
      outputTokens: '200',
      temperature: '',
      timeoutMs: String(LIMITS.timeoutMs),
    })

    // Shortcuts UI state
    const [selectedPlatform, setSelectedPlatform] = React.useState<Platform>(() => detectPlatform())
    const [recordingAction, setRecordingAction] = React.useState<ShortcutAction | null>(null)
    const [shortcutError, setShortcutError] = React.useState<string | null>(null)
    const [shortcutAdvisory, setShortcutAdvisory] = React.useState<ShortcutAdvisory | null>(null)
    const recorderBtnRef = React.useRef<HTMLButtonElement | null>(null)

    React.useEffect(() => {
      const unsubStore = store.subscribe(() => {
        setStoreSnap(store.getSnapshot())
      })
      const unsubConflict = conflictMonitor
        ? conflictMonitor.subscribe(() => {
            setConflictSnap(conflictMonitor.getSnapshot())
          })
        : () => {}
      return () => {
        unsubStore()
        unsubConflict()
      }
    }, [conflictMonitor])

    const loadAll = React.useCallback(async () => {
      const sid = store.getSnapshot().lastActiveSessionId ?? undefined
      setModelsState(prev => ({ ...prev, loading: true, error: false }))
      const tasks: [
        Promise<unknown>,
        Promise<Awaited<ReturnType<NextCueClientApi['fetchModels']>>>,
        Promise<unknown>,
      ] = [
        store.refreshSettings(true),
        api.fetchModels(sid),
        conflictMonitor ? conflictMonitor.refresh().catch(() => null) : Promise.resolve(null),
      ]
      const [, modelsRes] = await Promise.all(tasks)
      if (modelsRes.ok) {
        setModelsState({
          loading: false,
          current: modelsRes.data.current,
          choices: modelsRes.data.choices,
          error: false,
        })
      } else {
        setModelsState(prev => ({ ...prev, loading: false, error: true }))
      }
    }, [conflictMonitor])

    React.useEffect(() => {
      void loadAll()
    }, [loadAll, storeSnap.lastActiveSessionId])

    const settings = storeSnap.settings
    const config = settings?.config
    const canEditLine = settings?.canEditLine ?? false
    const currentModel = modelsState.current

    // Sync local form fields whenever persisted config changes.
    React.useEffect(() => {
      if (!config) return
      setDebounceInput(String(config.line.debounceMs))
      setCustomForm({
        inputTokens: String(config.local.custom.inputTokens),
        outputTokens: String(config.local.custom.outputTokens),
        temperature: config.local.custom.temperature === null ? '' : String(config.local.custom.temperature),
        timeoutMs: String(config.local.custom.timeoutMs),
      })
      if (config.line.performance === 'custom') {
        setCustomOpen(true)
      }
      if (config.line.route.kind === 'fixed') {
        setFixedModelKey(encodeModelChoice(config.line.route.provider, config.line.route.model))
      } else if (modelsState.choices.length > 0) {
        setFixedModelKey(prev => {
          if (prev && modelsState.choices.some(c => encodeModelChoice(c.provider, c.model) === prev)) {
            return prev
          }
          const first = modelsState.choices[0]!
          return encodeModelChoice(first.provider, first.model)
        })
      }
    }, [config, modelsState.choices])

    // Focus the active shortcut recorder button so pressing Tab/Escape/arrows goes directly into capture.
    React.useEffect(() => {
      if (recordingAction && recorderBtnRef.current) {
        recorderBtnRef.current.focus()
      }
    }, [recordingAction])

    // Determine effective target model for status & fallback mapping (follow_session vs fixed).
    const activeTargetModel: ModelChoice | null = React.useMemo(() => {
      if (!config) return currentModel
      if (config.line.route.kind === 'fixed') {
        const route = config.line.route
        const matched = modelsState.choices.find(
          c => c.provider === route.provider && c.model === route.model,
        )
        if (matched) return matched
        return { provider: route.provider, model: route.model, reasoningOff: 'unconfirmed' }
      }
      return currentModel
    }, [config, currentModel, modelsState.choices])

    const fallbackCandidates = React.useMemo(
      () => eligibleFallbacksFor(activeTargetModel, modelsState.choices),
      [activeTargetModel, modelsState.choices],
    )

    React.useEffect(() => {
      if (fallbackCandidates.length === 0) {
        setSelectedFallback('')
        return
      }
      if (!fallbackCandidates.some(c => c.model === selectedFallback)) {
        setSelectedFallback(fallbackCandidates[0]?.model ?? '')
      }
    }, [fallbackCandidates, selectedFallback])

    const needsOnboarding = Boolean(
      config && (!config.line.enabled || config.privacy.authorizedProviders.length === 0),
    )

    const reportWriteFailure = (stale?: boolean, code?: string) => {
      if (stale) {
        setBanner({ kind: 'error', text: t('status.stale') })
      } else if (code) {
        setBanner({ kind: 'error', text: t('status.error', { code }) })
      } else {
        setBanner({ kind: 'error', text: t('status.hostError') })
      }
    }

    const writeLinePatch = async (patch: Partial<LineConfig>) => {
      if (!config || !canEditLine || busy) return false
      setBusy(true)
      setBanner(null)
      try {
        const nextLine: LineConfig = { ...config.line, ...patch }
        const res = await store.writeSection('line', nextLine)
        if (!res.ok) {
          reportWriteFailure(res.stale, res.failure?.code)
          return false
        }
        setBanner({ kind: 'info', text: t('status.saved') })
        return true
      } finally {
        setBusy(false)
      }
    }

    const writeLocalConfig = async (nextLocal: NextCueConfig['local']) => {
      if (!config || busy) return false
      setBusy(true)
      setBanner(null)
      try {
        const res = await store.writeSection('local', nextLocal)
        if (!res.ok) {
          reportWriteFailure(res.stale, res.failure?.code)
          return false
        }
        setBanner({ kind: 'info', text: t('status.saved') })
        return true
      } finally {
        setBusy(false)
      }
    }

    const writePrivacyConfig = async (nextPrivacy: NextCueConfig['privacy']) => {
      if (!config || busy) return false
      setBusy(true)
      setBanner(null)
      try {
        const res = await store.writeSection('privacy', nextPrivacy)
        if (!res.ok) {
          reportWriteFailure(res.stale, res.failure?.code)
          return false
        }
        setBanner({ kind: 'info', text: t('status.saved') })
        return true
      } finally {
        setBusy(false)
      }
    }

    const handleOneClickEnable = async () => {
      const target = activeTargetModel ?? currentModel
      if (!target || busy) return
      setBusy(true)
      setBanner(null)
      try {
        const res = await store.enableAndAuthorizeProvider(target.provider)
        if (!res.ok) {
          reportWriteFailure(res.stale, res.failure?.code)
        } else if (res.enabledLine) {
          setBanner({ kind: 'info', text: t('onboarding.done', { provider: target.provider }) })
        } else {
          setBanner({
            kind: 'info',
            text: t('onboarding.done.readOnly', { provider: target.provider }),
          })
        }
      } finally {
        setBusy(false)
      }
    }

    const handleToggleDraftPermission = async (checked: boolean) => {
      if (!config || config.privacy.mode === 'strict' || busy) return
      const nextPrivacy: NextCueConfig['privacy'] = {
        ...config.privacy,
        permissions: {
          ...config.privacy.permissions,
          draft: checked,
        },
      }
      await writePrivacyConfig(nextPrivacy)
    }

    const handleSaveDebounce = async () => {
      if (!config || !canEditLine || busy) return
      const parsed = Number(debounceInput.trim())
      if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        setBanner({ kind: 'error', text: t('general.debounceMs.invalid') })
        return
      }
      await writeLinePatch({ debounceMs: parsed })
    }

    const handleRouteKindChange = async (kind: 'follow_session' | 'fixed') => {
      if (!config || !canEditLine || busy) return
      if (kind === 'follow_session') {
        if (config.line.route.kind !== 'follow_session') {
          await writeLinePatch({ route: { kind: 'follow_session' } })
        }
        return
      }
      const chosen =
        decodeModelChoice(fixedModelKey) ??
        (modelsState.choices[0]
          ? { provider: modelsState.choices[0].provider, model: modelsState.choices[0].model }
          : null)
      if (!chosen) return
      setFixedModelKey(encodeModelChoice(chosen.provider, chosen.model))
      await writeLinePatch({
        route: { kind: 'fixed', provider: chosen.provider, model: chosen.model },
      })
    }

    const handleApplyFixedModel = async (encoded: string) => {
      setFixedModelKey(encoded)
      const decoded = decodeModelChoice(encoded)
      if (!decoded || !config || !canEditLine || busy) return
      if (config.line.route.kind === 'fixed') {
        await writeLinePatch({
          route: { kind: 'fixed', provider: decoded.provider, model: decoded.model },
        })
      }
    }

    const handleSaveCustomParams = async () => {
      if (!config || busy) return
      const inputTokens = Number(customForm.inputTokens.trim())
      const outputTokens = Number(customForm.outputTokens.trim())
      const timeoutMs = Number(customForm.timeoutMs.trim())
      const rawTemp = customForm.temperature.trim()
      const temperature = rawTemp === '' ? null : Number(rawTemp)

      if (
        !Number.isSafeInteger(inputTokens) ||
        inputTokens <= 0 ||
        !Number.isSafeInteger(outputTokens) ||
        outputTokens <= 0 ||
        !Number.isSafeInteger(timeoutMs) ||
        timeoutMs <= 0 ||
        timeoutMs > LIMITS.timeoutMs ||
        (temperature !== null && !Number.isFinite(temperature))
      ) {
        setBanner({ kind: 'error', text: t('model.custom.invalid') })
        return
      }

      await writeLocalConfig({
        ...config.local,
        custom: { inputTokens, outputTokens, temperature, timeoutMs },
      })
    }

    const handleAuthorizeProvider = async (provider: string, authorize: boolean) => {
      if (!config || busy) return
      const existing = config.privacy.authorizedProviders
      const nextProviders = authorize
        ? existing.includes(provider)
          ? existing
          : [...existing, provider]
        : existing.filter(p => p !== provider)
      await writePrivacyConfig({
        ...config.privacy,
        authorizedProviders: nextProviders,
      })
    }

    const handleApproveFallback = async () => {
      if (!config || !activeTargetModel || !selectedFallback || busy) return
      const filtered = config.privacy.approvedFallbacks.filter(
        item =>
          !(item.provider === activeTargetModel.provider && item.fromModel === activeTargetModel.model),
      )
      await writePrivacyConfig({
        ...config.privacy,
        approvedFallbacks: [
          ...filtered,
          {
            provider: activeTargetModel.provider,
            fromModel: activeTargetModel.model,
            toModel: selectedFallback,
          },
        ],
      })
    }

    const handleRemoveFallback = async (provider: string, fromModel: string) => {
      if (!config || busy) return
      await writePrivacyConfig({
        ...config.privacy,
        approvedFallbacks: config.privacy.approvedFallbacks.filter(
          item => !(item.provider === provider && item.fromModel === fromModel),
        ),
      })
    }

    const handleRecordShortcutKey = async (action: ShortcutAction, event: React.KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      if (!config || busy) return

      const built = buildShortcutFromKeyEvent(event.nativeEvent)
      if (!built.ok) {
        setShortcutError(t(`shortcuts.err.${built.error}`))
        return
      }

      const platformBindings = config.local.shortcuts[selectedPlatform]
      const hostShortcuts = services?.getHostShortcuts?.()
      const validation = validateShortcutBinding(built.binding, {
        platform: selectedPlatform,
        action,
        currentPlatformBindings: platformBindings,
        ...(hostShortcuts ? { hostShortcuts } : {}),
      })

      if (!validation.ok) {
        const params = validation.conflictAction
          ? { action: t(`shortcuts.action.${validation.conflictAction}`) }
          : undefined
        setShortcutError(t(`shortcuts.err.${validation.error}`, params))
        return
      }

      setShortcutError(null)
      setShortcutAdvisory(validation.advisory)
      setRecordingAction(null)

      const nextShortcuts: NextCueConfig['local']['shortcuts'] = {
        ...config.local.shortcuts,
        [selectedPlatform]: {
          ...platformBindings,
          [action]: validation.binding,
        },
      }
      await writeLocalConfig({ ...config.local, shortcuts: nextShortcuts })
    }

    const handleUnbindShortcut = async (action: ShortcutAction) => {
      if (!config || busy) return
      setRecordingAction(null)
      setShortcutError(null)
      setShortcutAdvisory(null)
      const nextShortcuts: NextCueConfig['local']['shortcuts'] = {
        ...config.local.shortcuts,
        [selectedPlatform]: {
          ...config.local.shortcuts[selectedPlatform],
          [action]: null,
        },
      }
      await writeLocalConfig({ ...config.local, shortcuts: nextShortcuts })
    }

    const handleResetPlatformShortcuts = async () => {
      if (!config || busy) return
      setRecordingAction(null)
      setShortcutError(null)
      setShortcutAdvisory(null)
      const nextShortcuts: NextCueConfig['local']['shortcuts'] = {
        ...config.local.shortcuts,
        [selectedPlatform]: { ...DEFAULT_SHORTCUTS[selectedPlatform] },
      }
      await writeLocalConfig({ ...config.local, shortcuts: nextShortcuts })
    }

    const availableProviders = React.useMemo(
      () => uniqueProviders(modelsState.choices, activeTargetModel),
      [modelsState.choices, activeTargetModel],
    )
    const authorizedProviders = config?.privacy.authorizedProviders ?? []
    const unauthorizedProviders = availableProviders.filter(p => !authorizedProviders.includes(p))
    const currentMapping =
      config && activeTargetModel
        ? config.privacy.approvedFallbacks.find(
            f => f.provider === activeTargetModel.provider && f.fromModel === activeTargetModel.model,
          ) ?? null
        : null

    const showConflictBanner = Boolean(
      conflictSnap && !conflictSnap.dismissed && conflictSnap.report.kind !== 'none',
    )
    const conflictKind = conflictSnap?.report.kind ?? 'none'
    const conflictEvidence = conflictSnap?.report.evidence ?? []
    const isStrictMode = config?.privacy.mode === 'strict'

    return (
      <div className="nextcue-settings" data-nextcue-settings="true">
        <div className="nextcue-settings-header">
          <div>
            <h2 className="nextcue-settings-title">{t('header.title')}</h2>
            <p className="nextcue-settings-subtitle">{t('header.subtitle')}</p>
          </div>
          <button
            type="button"
            className="nextcue-btn"
            disabled={busy || storeSnap.loading}
            onClick={() => void loadAll()}
          >
            {t('model.refresh')}
          </button>
        </div>

        {/* Read-Only Competing Plugin Conflict Detection Banner */}
        {showConflictBanner && conflictKind !== 'none' && (
          <section
            className={`nextcue-card ${
              conflictKind === 'active_coexistence' ? 'nextcue-card-warn' : 'nextcue-card-notice'
            }`}
            role="status"
            data-nextcue-conflict-banner={conflictKind}
          >
            <h3 className="nextcue-card-title">{t(`conflict.banner.title.${conflictKind}`)}</h3>
            <p className="nextcue-card-desc">{t(`conflict.banner.body.${conflictKind}`)}</p>
            {conflictEvidence.length > 0 && (
              <div className="nextcue-pill-list">
                {conflictEvidence.map((item, idx) => (
                  <span key={`${item.source}:${item.label}:${idx}`} className="nextcue-badge">
                    {`${t('conflict.evidence.label')} (${item.source}): ${item.label}${
                      item.detail ? ` · ${item.detail}` : ''
                    }`}
                  </span>
                ))}
              </div>
            )}
            <div className="nextcue-row-wrap">
              {config?.line.enabled && (
                <button
                  type="button"
                  className="nextcue-btn"
                  disabled={!canEditLine || busy}
                  data-nextcue-conflict-disable="true"
                  onClick={() => void writeLinePatch({ enabled: false })}
                >
                  {canEditLine
                    ? t('conflict.action.disableSelf')
                    : t('conflict.action.disableSelfReadOnly')}
                </button>
              )}
              <button
                type="button"
                className="nextcue-btn"
                data-nextcue-conflict-ignore="true"
                onClick={() => conflictMonitor?.dismiss()}
              >
                {t('conflict.action.ignore')}
              </button>
            </div>
          </section>
        )}

        {/* Pinned Outbound Data Transparency Notice */}
        <section className="nextcue-card nextcue-card-notice" data-nextcue-privacy-notice="true">
          <h3 className="nextcue-card-title">{t('privacy.notice.title')}</h3>
          <p className="nextcue-card-desc">{t('privacy.notice.body')}</p>
        </section>

        {banner && (
          <div
            role="status"
            className={`nextcue-feedback ${banner.kind === 'error' ? 'nextcue-feedback-error' : ''}`}
            data-nextcue-feedback={banner.kind}
          >
            {banner.text}
          </div>
        )}

        {!settings && storeSnap.loading && (
          <div className="nextcue-card">
            <p className="nextcue-card-desc">{t('status.loading')}</p>
          </div>
        )}

        {!settings && !storeSnap.loading && storeSnap.error && (
          <div className="nextcue-card nextcue-card-warn" role="alert">
            <p className="nextcue-card-desc">
              {storeSnap.error === 'host_error'
                ? t('status.hostError')
                : t('status.error', { code: storeSnap.error.code })}
            </p>
          </div>
        )}

        {settings && config && (
          <>
            {/* One-Click Onboarding Card */}
            {needsOnboarding && (
              <section className="nextcue-card nextcue-card-notice" data-nextcue-onboarding="true">
                <h3 className="nextcue-card-title">{t('onboarding.title')}</h3>
                <p className="nextcue-card-desc">{t('onboarding.desc')}</p>
                <div>
                  {activeTargetModel ? (
                    <button
                      type="button"
                      className="nextcue-btn nextcue-btn-primary"
                      disabled={busy}
                      data-nextcue-onboarding-cta="true"
                      onClick={() => void handleOneClickEnable()}
                    >
                      {busy
                        ? t('onboarding.busy')
                        : canEditLine
                          ? t('onboarding.cta', { provider: activeTargetModel.provider })
                          : t('onboarding.cta.readOnlyLine', { provider: activeTargetModel.provider })}
                    </button>
                  ) : (
                    <span className="nextcue-row-desc">{t('onboarding.cta.noSession')}</span>
                  )}
                </div>
              </section>
            )}

            {/* Read-only Loader Line Banner */}
            {!canEditLine && (
              <section className="nextcue-card nextcue-card-warn" data-nextcue-readonly-line="true">
                <h3 className="nextcue-card-title">{t('readonly.banner.title')}</h3>
                <p className="nextcue-card-desc">{t('readonly.banner.body')}</p>
              </section>
            )}

            {/* Section 1: General */}
            <section className="nextcue-card" data-nextcue-section="general">
              <h3 className="nextcue-card-title">{t('section.general')}</h3>

              <label className="nextcue-row">
                <span className="nextcue-row-meta">
                  <span className="nextcue-row-label">
                    {t('switch.enabled.label')}
                    {!canEditLine && <span className="nextcue-badge">{t('readonly.badge')}</span>}
                  </span>
                  <span className="nextcue-row-desc">{t('switch.enabled.desc')}</span>
                </span>
                <input
                  type="checkbox"
                  className="nextcue-switch"
                  data-nextcue-toggle="enabled"
                  checked={config.line.enabled}
                  disabled={!canEditLine || busy}
                  onChange={e => void writeLinePatch({ enabled: e.target.checked })}
                />
              </label>

              <div className="nextcue-divider" />

              <label className="nextcue-row">
                <span className="nextcue-row-meta">
                  <span className="nextcue-row-label">
                    {t('switch.nextMessage.label')}
                    {!canEditLine && <span className="nextcue-badge">{t('readonly.badge')}</span>}
                  </span>
                  <span className="nextcue-row-desc">{t('switch.nextMessage.desc')}</span>
                </span>
                <input
                  type="checkbox"
                  className="nextcue-switch"
                  data-nextcue-toggle="nextMessage"
                  checked={config.line.nextMessage}
                  disabled={!canEditLine || busy}
                  onChange={e => void writeLinePatch({ nextMessage: e.target.checked })}
                />
              </label>

              <div className="nextcue-divider" />

              <label className="nextcue-row">
                <span className="nextcue-row-meta">
                  <span className="nextcue-row-label">
                    {t('switch.draftContinuation.label')}
                    {!canEditLine && <span className="nextcue-badge">{t('readonly.badge')}</span>}
                  </span>
                  <span className="nextcue-row-desc">{t('switch.draftContinuation.desc')}</span>
                </span>
                <input
                  type="checkbox"
                  className="nextcue-switch"
                  data-nextcue-toggle="draftContinuation"
                  checked={config.line.draftContinuation}
                  disabled={!canEditLine || busy}
                  onChange={e => void writeLinePatch({ draftContinuation: e.target.checked })}
                />
              </label>

              <div className="nextcue-divider" />

              <label className="nextcue-row">
                <span className="nextcue-row-meta">
                  <span className="nextcue-row-label">
                    {t('switch.draftPermission.label')}
                    {isStrictMode && (
                      <span className="nextcue-badge nextcue-badge-warn">
                        {t('switch.draftPermission.strictLocked')}
                      </span>
                    )}
                  </span>
                  <span className="nextcue-row-desc">{t('switch.draftPermission.desc')}</span>
                </span>
                <input
                  type="checkbox"
                  className="nextcue-switch"
                  data-nextcue-toggle="privacyDraft"
                  checked={config.privacy.permissions.draft}
                  disabled={isStrictMode || busy}
                  onChange={e => void handleToggleDraftPermission(e.target.checked)}
                />
              </label>

              {config.line.draftContinuation && !config.privacy.permissions.draft && (
                <div className="nextcue-inline-note" data-nextcue-draft-hint="need-permission">
                  {t('switch.draftPairHint.needPermission')}
                </div>
              )}
              {!config.line.draftContinuation && config.privacy.permissions.draft && (
                <div className="nextcue-inline-note" data-nextcue-draft-hint="need-feature">
                  {t('switch.draftPairHint.needFeature')}
                </div>
              )}

              <div className="nextcue-divider" />

              <div className="nextcue-row">
                <div className="nextcue-row-meta">
                  <span className="nextcue-row-label">
                    {t('general.maxCandidates.label')}
                    {!canEditLine && <span className="nextcue-badge">{t('readonly.badge')}</span>}
                  </span>
                  <span className="nextcue-row-desc">{t('general.maxCandidates.desc')}</span>
                </div>
                <div className="nextcue-segmented">
                  {CANDIDATE_COUNTS.map(count => (
                    <button
                      key={count}
                      type="button"
                      className={`nextcue-btn ${
                        config.line.maxCandidates === count ? 'nextcue-btn-active' : ''
                      }`}
                      data-nextcue-max-candidates={count}
                      disabled={!canEditLine || busy}
                      onClick={() => void writeLinePatch({ maxCandidates: count })}
                    >
                      {count}
                    </button>
                  ))}
                </div>
              </div>

              <details className="nextcue-details">
                <summary className="nextcue-details-summary">{t('general.advanced.summary')}</summary>
                <div className="nextcue-details-body">
                  <div className="nextcue-row">
                    <div className="nextcue-row-meta">
                      <label className="nextcue-row-label" htmlFor="nextcue-debounce-ms">
                        {t('general.debounceMs.label')}
                        {!canEditLine && <span className="nextcue-badge">{t('readonly.badge')}</span>}
                      </label>
                      <span className="nextcue-row-desc">{t('general.debounceMs.desc')}</span>
                    </div>
                    <div className="nextcue-row-wrap">
                      <input
                        id="nextcue-debounce-ms"
                        type="number"
                        min={1}
                        step={50}
                        className="nextcue-input nextcue-input-sm"
                        data-nextcue-input="debounceMs"
                        value={debounceInput}
                        disabled={!canEditLine || busy}
                        onChange={e => setDebounceInput(e.target.value)}
                      />
                      <button
                        type="button"
                        className="nextcue-btn"
                        data-nextcue-save="debounceMs"
                        disabled={!canEditLine || busy}
                        onClick={() => void handleSaveDebounce()}
                      >
                        {t('general.debounceMs.apply')}
                      </button>
                    </div>
                  </div>
                </div>
              </details>
            </section>

            {/* Section 2: Models & Performance */}
            <section className="nextcue-card" data-nextcue-section="models">
              <h3 className="nextcue-card-title">{t('section.model')}</h3>

              {/* Route mode: follow_session vs fixed */}
              <div className="nextcue-row">
                <div className="nextcue-row-meta">
                  <span className="nextcue-row-label">
                    {t('model.route.label')}
                    {!canEditLine && <span className="nextcue-badge">{t('readonly.badge')}</span>}
                  </span>
                  <span className="nextcue-row-desc">{t('model.route.desc')}</span>
                </div>
                <div className="nextcue-segmented">
                  <button
                    type="button"
                    className={`nextcue-btn ${
                      config.line.route.kind === 'follow_session' ? 'nextcue-btn-active' : ''
                    }`}
                    data-nextcue-route-kind="follow_session"
                    disabled={!canEditLine || busy}
                    onClick={() => void handleRouteKindChange('follow_session')}
                  >
                    {t('model.route.follow')}
                  </button>
                  <button
                    type="button"
                    className={`nextcue-btn ${
                      config.line.route.kind === 'fixed' ? 'nextcue-btn-active' : ''
                    }`}
                    data-nextcue-route-kind="fixed"
                    disabled={!canEditLine || busy || modelsState.choices.length === 0}
                    onClick={() => void handleRouteKindChange('fixed')}
                  >
                    {t('model.route.fixed')}
                  </button>
                </div>
              </div>

              {config.line.route.kind === 'fixed' && (
                <div className="nextcue-row-wrap" data-nextcue-fixed-route-picker="true">
                  {modelsState.choices.length > 0 ? (
                    <select
                      aria-label={t('model.fixed.selectLabel')}
                      className="nextcue-select"
                      data-nextcue-select="fixedModel"
                      value={fixedModelKey}
                      disabled={!canEditLine || busy}
                      onChange={e => void handleApplyFixedModel(e.target.value)}
                    >
                      {modelsState.choices.map(choice => {
                        const encoded = encodeModelChoice(choice.provider, choice.model)
                        return (
                          <option key={encoded} value={encoded}>
                            {`${choice.provider} / ${choice.label ?? choice.model} (${t(
                              `model.reasoning.${choice.reasoningOff}`,
                            )})`}
                          </option>
                        )
                      })}
                    </select>
                  ) : (
                    <span className="nextcue-row-desc">{t('model.fixed.empty')}</span>
                  )}
                </div>
              )}

              <div className="nextcue-divider" />

              {/* Active target model status */}
              <div className="nextcue-row">
                <div className="nextcue-row-meta">
                  <span className="nextcue-row-label">
                    {config.line.route.kind === 'fixed'
                      ? t('model.current.label.fixed')
                      : t('model.current.label.follow')}
                  </span>
                  {activeTargetModel ? (
                    <span className="nextcue-row-desc" data-nextcue-current-model="true">
                      {`${t('model.provider')}: ${activeTargetModel.provider} · ${t('model.id')}: ${
                        activeTargetModel.label ?? activeTargetModel.model
                      }`}
                    </span>
                  ) : (
                    <span className="nextcue-row-desc">{t('model.current.none')}</span>
                  )}
                </div>

                {activeTargetModel && (
                  <div className="nextcue-pill-list">
                    <span
                      className={`nextcue-badge ${
                        activeTargetModel.reasoningOff === 'unconfirmed'
                          ? 'nextcue-badge-warn'
                          : 'nextcue-badge-ok'
                      }`}
                      data-nextcue-reasoning-status={activeTargetModel.reasoningOff}
                    >
                      {t(`model.reasoning.${activeTargetModel.reasoningOff}`)}
                    </span>
                    <span
                      className={`nextcue-badge ${
                        authorizedProviders.includes(activeTargetModel.provider)
                          ? 'nextcue-badge-ok'
                          : 'nextcue-badge-warn'
                      }`}
                    >
                      {authorizedProviders.includes(activeTargetModel.provider)
                        ? t('model.authorized')
                        : t('model.unauthorized')}
                    </span>
                  </div>
                )}
              </div>

              <div className="nextcue-divider" />

              {/* 4 Performance Modes */}
              <div className="nextcue-row-meta">
                <span className="nextcue-row-label">
                  {t('model.performance.label')}
                  {!canEditLine && <span className="nextcue-badge">{t('readonly.badge')}</span>}
                </span>
                <span className="nextcue-row-desc">{t('model.performance.desc')}</span>
                <div className="nextcue-perf-grid">
                  {PERFORMANCE_MODES.map(mode => (
                    <button
                      key={mode}
                      type="button"
                      className={`nextcue-perf-card ${
                        config.line.performance === mode ? 'nextcue-perf-card-active' : ''
                      }`}
                      data-nextcue-performance={mode}
                      disabled={!canEditLine || busy}
                      onClick={() => void writeLinePatch({ performance: mode })}
                    >
                      <span className="nextcue-perf-title">{t(`model.perf.${mode}`)}</span>
                      <span className="nextcue-perf-hint">{t(`model.perf.${mode}.hint`)}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Collapsible Custom Performance Parameters */}
              <details
                className="nextcue-details"
                open={customOpen}
                onToggle={e => setCustomOpen((e.currentTarget as HTMLDetailsElement).open)}
                data-nextcue-custom-details="true"
              >
                <summary className="nextcue-details-summary">{t('model.custom.summary')}</summary>
                <div className="nextcue-details-body">
                  <div className="nextcue-grid-2">
                    <label className="nextcue-field">
                      <span className="nextcue-field-label">{t('model.custom.inputTokens')}</span>
                      <input
                        type="number"
                        min={1}
                        step={100}
                        className="nextcue-input"
                        data-nextcue-input="inputTokens"
                        value={customForm.inputTokens}
                        disabled={busy}
                        onChange={e =>
                          setCustomForm(prev => ({ ...prev, inputTokens: e.target.value }))
                        }
                      />
                    </label>
                    <label className="nextcue-field">
                      <span className="nextcue-field-label">{t('model.custom.outputTokens')}</span>
                      <input
                        type="number"
                        min={1}
                        step={10}
                        className="nextcue-input"
                        data-nextcue-input="outputTokens"
                        value={customForm.outputTokens}
                        disabled={busy}
                        onChange={e =>
                          setCustomForm(prev => ({ ...prev, outputTokens: e.target.value }))
                        }
                      />
                    </label>
                    <label className="nextcue-field">
                      <span className="nextcue-field-label">{t('model.custom.temperature')}</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="null"
                        className="nextcue-input"
                        data-nextcue-input="temperature"
                        value={customForm.temperature}
                        disabled={busy}
                        onChange={e =>
                          setCustomForm(prev => ({ ...prev, temperature: e.target.value }))
                        }
                      />
                    </label>
                    <label className="nextcue-field">
                      <span className="nextcue-field-label">{t('model.custom.timeoutMs')}</span>
                      <input
                        type="number"
                        min={1}
                        max={LIMITS.timeoutMs}
                        step={100}
                        className="nextcue-input"
                        data-nextcue-input="timeoutMs"
                        value={customForm.timeoutMs}
                        disabled={busy}
                        onChange={e =>
                          setCustomForm(prev => ({ ...prev, timeoutMs: e.target.value }))
                        }
                      />
                    </label>
                  </div>
                  <div>
                    <button
                      type="button"
                      className="nextcue-btn nextcue-btn-primary"
                      data-nextcue-save="custom"
                      disabled={busy}
                      onClick={() => void handleSaveCustomParams()}
                    >
                      {t('model.custom.save')}
                    </button>
                  </div>
                </div>
              </details>

              <div className="nextcue-divider" />

              {/* Authorized Providers */}
              <div className="nextcue-row-meta">
                <span className="nextcue-row-label">{t('model.providers.title')}</span>
                {authorizedProviders.length === 0 ? (
                  <span className="nextcue-row-desc">{t('model.providers.empty')}</span>
                ) : (
                  <div className="nextcue-pill-list">
                    {authorizedProviders.map(provider => (
                      <span key={provider} className="nextcue-pill">
                        <span>{provider}</span>
                        <button
                          type="button"
                          className="nextcue-btn"
                          disabled={busy}
                          onClick={() => void handleAuthorizeProvider(provider, false)}
                        >
                          {t('model.providers.revoke')}
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {unauthorizedProviders.length > 0 && (
                <div className="nextcue-row-meta">
                  <span className="nextcue-row-label">{t('model.providers.available')}</span>
                  <div className="nextcue-pill-list">
                    {unauthorizedProviders.map(provider => (
                      <button
                        key={provider}
                        type="button"
                        className="nextcue-btn"
                        disabled={busy}
                        data-nextcue-authorize-provider={provider}
                        onClick={() => void handleAuthorizeProvider(provider, true)}
                      >
                        {t('model.providers.authorize', { provider })}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Same-Provider Non-Reasoning Fallback Mapping */}
              {activeTargetModel && activeTargetModel.reasoningOff === 'unconfirmed' && (
                <>
                  <div className="nextcue-divider" />
                  <div className="nextcue-row-meta" data-nextcue-fallback-panel="true">
                    <span className="nextcue-row-label">{t('fallback.title')}</span>
                    <span className="nextcue-row-desc">
                      {t('fallback.desc', {
                        provider: activeTargetModel.provider,
                        model: activeTargetModel.model,
                      })}
                    </span>
                    {currentMapping && (
                      <span className="nextcue-badge nextcue-badge-ok">
                        {t('fallback.currentMapped', { toModel: currentMapping.toModel })}
                      </span>
                    )}
                    {fallbackCandidates.length > 0 ? (
                      <div className="nextcue-row">
                        <select
                          aria-label={t('fallback.select.label')}
                          className="nextcue-select"
                          value={selectedFallback}
                          disabled={busy}
                          onChange={e => setSelectedFallback(e.target.value)}
                        >
                          {fallbackCandidates.map(choice => (
                            <option key={choice.model} value={choice.model}>
                              {choice.label ? `${choice.label} (${choice.model})` : choice.model}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="nextcue-btn nextcue-btn-primary"
                          disabled={busy || !selectedFallback}
                          onClick={() => void handleApproveFallback()}
                        >
                          {t('fallback.save')}
                        </button>
                      </div>
                    ) : (
                      <span className="nextcue-row-desc">
                        {t('fallback.noneAvailable', { provider: activeTargetModel.provider })}
                      </span>
                    )}
                  </div>
                </>
              )}

              {config.privacy.approvedFallbacks.length > 0 && (
                <>
                  <div className="nextcue-divider" />
                  <div className="nextcue-row-meta">
                    <span className="nextcue-row-label">{t('fallback.activeList')}</span>
                    <div className="nextcue-pill-list">
                      {config.privacy.approvedFallbacks.map(item => (
                        <span key={`${item.provider}:${item.fromModel}`} className="nextcue-pill">
                          <span>{`${item.provider}: ${item.fromModel} → ${item.toModel}`}</span>
                          <button
                            type="button"
                            className="nextcue-btn"
                            disabled={busy}
                            onClick={() => void handleRemoveFallback(item.provider, item.fromModel)}
                          >
                            {t('fallback.remove')}
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </section>

            {/* Section 3: Shortcuts */}
            <section className="nextcue-card" data-nextcue-section="shortcuts">
              <div className="nextcue-row">
                <div className="nextcue-row-meta">
                  <h3 className="nextcue-card-title">{t('section.shortcuts')}</h3>
                  <p className="nextcue-card-desc">{t('shortcuts.desc')}</p>
                </div>
                <button
                  type="button"
                  className="nextcue-btn"
                  data-nextcue-shortcuts-reset="true"
                  disabled={busy}
                  onClick={() => void handleResetPlatformShortcuts()}
                >
                  {t('shortcuts.resetPlatform')}
                </button>
              </div>

              <div className="nextcue-segmented" role="tablist">
                {PLATFORMS.map(platform => (
                  <button
                    key={platform}
                    type="button"
                    role="tab"
                    aria-selected={selectedPlatform === platform}
                    className={`nextcue-btn ${
                      selectedPlatform === platform ? 'nextcue-btn-active' : ''
                    }`}
                    data-nextcue-platform-tab={platform}
                    onClick={() => {
                      setSelectedPlatform(platform)
                      setRecordingAction(null)
                      setShortcutError(null)
                      setShortcutAdvisory(null)
                    }}
                  >
                    {t(`shortcuts.platform.${platform}`)}
                  </button>
                ))}
              </div>

              {shortcutError && (
                <div
                  role="alert"
                  className="nextcue-feedback nextcue-feedback-error"
                  data-nextcue-shortcut-error="true"
                >
                  {shortcutError}
                </div>
              )}

              {shortcutAdvisory &&
                (shortcutAdvisory.macosSpaceSwitch ||
                  (shortcutAdvisory.hostConflicts && shortcutAdvisory.hostConflicts.length > 0) ||
                  shortcutAdvisory.hostIssue) && (
                  <div className="nextcue-inline-note" data-nextcue-shortcut-advisory="true">
                    {shortcutAdvisory.macosSpaceSwitch && (
                      <div>{t('shortcuts.advisory.macosSpaceSwitch')}</div>
                    )}
                    {shortcutAdvisory.hostConflicts && shortcutAdvisory.hostConflicts.length > 0 && (
                      <div>
                        {t('shortcuts.advisory.hostConflict', {
                          conflicts: shortcutAdvisory.hostConflicts.join(', '),
                        })}
                      </div>
                    )}
                    {shortcutAdvisory.hostIssue && (
                      <div>
                        {t('shortcuts.advisory.hostIssue', { issue: shortcutAdvisory.hostIssue })}
                      </div>
                    )}
                  </div>
                )}

              <div className="nextcue-shortcut-list">
                {ACTIONS.map(action => {
                  const binding = config.local.shortcuts[selectedPlatform][action]
                  const isRecording = recordingAction === action
                  return (
                    <div
                      key={action}
                      className="nextcue-shortcut-row"
                      data-nextcue-shortcut-row={action}
                    >
                      <span className="nextcue-row-label">{t(`shortcuts.action.${action}`)}</span>
                      <div className="nextcue-row-wrap">
                        <span
                          className={`nextcue-keycap ${
                            binding === null ? 'nextcue-keycap-unbound' : ''
                          }`}
                          data-nextcue-shortcut-value={binding ?? 'unbound'}
                        >
                          {binding
                            ? formatShortcutForDisplay(binding, selectedPlatform)
                            : t('shortcuts.unbound')}
                        </span>
                        {isRecording ? (
                          <>
                            <button
                              ref={recorderBtnRef}
                              type="button"
                              className="nextcue-btn nextcue-btn-primary"
                              data-nextcue-shortcut-capture={action}
                              onKeyDown={e => void handleRecordShortcutKey(action, e)}
                            >
                              {t('shortcuts.recording')}
                            </button>
                            <button
                              type="button"
                              className="nextcue-btn"
                              onClick={() => {
                                setRecordingAction(null)
                                setShortcutError(null)
                              }}
                            >
                              {t('shortcuts.cancel')}
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="nextcue-btn"
                              data-nextcue-shortcut-record={action}
                              disabled={busy}
                              onClick={() => {
                                setRecordingAction(action)
                                setShortcutError(null)
                                setShortcutAdvisory(null)
                              }}
                            >
                              {t('shortcuts.record')}
                            </button>
                            <button
                              type="button"
                              className="nextcue-btn"
                              data-nextcue-shortcut-unbind={action}
                              disabled={busy || binding === null}
                              onClick={() => void handleUnbindShortcut(action)}
                            >
                              {t('shortcuts.unbind')}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>

              <details className="nextcue-details">
                <summary className="nextcue-details-summary">{t('shortcuts.advanced.summary')}</summary>
                <div className="nextcue-details-body">
                  <p className="nextcue-card-desc">{t('shortcuts.advanced.body')}</p>
                </div>
              </details>
            </section>
          </>
        )}
      </div>
    )
  }
}
