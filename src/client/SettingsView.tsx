// Complete 7-section single-page native settings.section ('draftahead', Phases 1–4):
// 1. General  2. Models & Performance  3. Personalization  4. Shortcuts
// 5. Usage & Budget  6. Privacy & Data  7. About
import React from './react.ts'
import { ACTIONS, DEFAULT_SHORTCUTS, LIMITS, OUTCOMES, PLATFORMS } from '../shared/constants.ts'
import type {
  HistorySessionSummary,
  LineConfig,
  MemoryCard,
  ModelChoice,
  DraftAheadConfig,
  Permissions,
  Platform,
  PrivacyMode,
  ShortcutAction,
  Statistics,
} from '../shared/contracts.ts'
import { waitForRetry, type ApiResult, type DraftAheadClientApi } from './api.ts'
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
import {
  budgetToFormValues,
  buildPrivacyForMode,
  computeAcceptanceSummary,
  computeTokenTotals,
  formatCostValue,
  formatTokenReading,
  DRAFTAHEAD_LICENSE,
  DRAFTAHEAD_VERSION,
  parseBudgetFormValues,
  validateManualRuleInput,
  type BudgetFormValues,
} from './settings-helpers.ts'
import type { ClientStoreSnapshot, DraftAheadClientStore } from './store.ts'

type BannerState =
  | { readonly kind: 'info'; readonly text: string }
  | { readonly kind: 'error'; readonly text: string }
  | null

type PerformanceMode = LineConfig['performance']
type MemoryScopeTab = 'global' | 'project'
type StatsPeriodTab = 'day' | 'month'
type PermissionKey = keyof Permissions

type ScopeMemoryState = {
  readonly status: 'loading' | 'ready' | 'no_session' | 'unavailable' | 'error'
  readonly cards: readonly MemoryCard[]
  readonly historySessionIds: readonly string[]
  readonly availableHistorySessions: readonly HistorySessionSummary[]
}

const PERFORMANCE_MODES: readonly PerformanceMode[] = ['fast', 'balanced', 'quality', 'custom']
const CANDIDATE_COUNTS: readonly (1 | 2 | 3)[] = [1, 2, 3]
const PRIVACY_MODES: readonly PrivacyMode[] = ['strict', 'standard', 'personalized']
const PERMISSION_KEYS: readonly PermissionKey[] = [
  'sessionContext',
  'globalPreferences',
  'projectPreferences',
  'draft',
  'historyAnalysis',
  'historyToModel',
  'feedbackLearning',
  'feedbackToModel',
]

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

function budgetBadgeClass(status: Statistics['day']['budget']): string {
  if (status === 'paused') return 'draftahead-badge draftahead-badge-danger'
  if (status === 'warning' || status === 'unknown') return 'draftahead-badge draftahead-badge-warn'
  if (status === 'active') return 'draftahead-badge draftahead-badge-ok'
  return 'draftahead-badge'
}

export type SettingsViewServices = {
  readonly conflictMonitor?: PluginConflictMonitor | undefined
  readonly getHostShortcuts?: (() => ShortcutsClientService | undefined) | undefined
}

export function createSettingsView(
  api: DraftAheadClientApi,
  store: DraftAheadClientStore,
  fallbackTranslator?: LocaleTranslate,
  services?: SettingsViewServices,
) {
  return function DraftAheadSettingsView(props: SettingsSectionStandardProps) {
    const storeSnap = React.useSyncExternalStore(store.subscribe, store.getSnapshot)
    // A different session must not inherit the previous project's cards, checkboxes or pending edits.
    return <SettingsPanel key={JSON.stringify(storeSnap.lastActiveSessionId)} {...props} storeSnap={storeSnap} />
  }

  function SettingsPanel(props: SettingsSectionStandardProps & { storeSnap: ClientStoreSnapshot }) {
    const { storeSnap } = props
    const t = props.t ?? fallbackTranslator ?? createFallbackTranslator()
    const conflictMonitor = services?.conflictMonitor

    const view = React.useRef<AbortController | null>(null)
    const memoryRead = React.useRef(0)
    const statsRead = React.useRef(0)
    const modelRead = React.useRef(0)
    const [conflictSnap, setConflictSnap] = React.useState(() =>
      conflictMonitor ? conflictMonitor.getSnapshot() : null,
    )
    const [modelsState, setModelsState] = React.useState<{
      loading: boolean
      current: ModelChoice | null
      choices: ModelChoice[]
      error: boolean
    }>({ loading: true, current: null, choices: [], error: false })
    const [globalMemory, setGlobalMemory] = React.useState<ScopeMemoryState>({
      status: 'loading',
      cards: [],
      historySessionIds: [],
      availableHistorySessions: [],
    })
    const [projectMemory, setProjectMemory] = React.useState<ScopeMemoryState>({
      status: 'no_session',
      cards: [],
      historySessionIds: [],
      availableHistorySessions: [],
    })
    const [statsState, setStatsState] = React.useState<{
      loading: boolean
      data: Statistics | null
      error: boolean
    }>({ loading: true, data: null, error: false })

    const [busy, setBusy] = React.useState(false)
    const [banner, setBanner] = React.useState<BannerState>(null)

    // General & Models form state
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

    // Personalization state
    const [memoryTab, setMemoryTab] = React.useState<MemoryScopeTab>('global')
    const [newRuleText, setNewRuleText] = React.useState('')
    const [memoryError, setMemoryError] = React.useState<string | null>(null)
    const [editingCardId, setEditingCardId] = React.useState<string | null>(null)
    const [editingRuleText, setEditingRuleText] = React.useState('')
    const [limitsForm, setLimitsForm] = React.useState({
      maxGlobalRules: String(LIMITS.rulesPerScope),
      maxProjectRules: String(LIMITS.rulesPerScope),
    })
    const [confirmClear, setConfirmClear] = React.useState<
      'scope' | 'all' | 'privacy_all' | 'stats' | null
    >(null)

    // Shortcuts UI state
    const [selectedPlatform, setSelectedPlatform] = React.useState<Platform>(() => detectPlatform())
    const [recordingAction, setRecordingAction] = React.useState<ShortcutAction | null>(null)
    const [shortcutError, setShortcutError] = React.useState<string | null>(null)
    const [shortcutAdvisory, setShortcutAdvisory] = React.useState<ShortcutAdvisory | null>(null)
    const recorderBtnRef = React.useRef<HTMLButtonElement | null>(null)

    // Usage & Budget UI state
    const [statsPeriod, setStatsPeriod] = React.useState<StatsPeriodTab>('day')
    const [budgetForm, setBudgetForm] = React.useState<BudgetFormValues>(() => budgetToFormValues(null))
    const [budgetError, setBudgetError] = React.useState<string | null>(null)

    // Privacy history allowlist selection state
    const [selectedHistoryIds, setSelectedHistoryIds] = React.useState<string[]>([])

    React.useLayoutEffect(() => {
      const controller = new AbortController()
      view.current = controller
      const unsubConflict = conflictMonitor
        ? conflictMonitor.subscribe(() => {
            setConflictSnap(conflictMonitor.getSnapshot())
          })
        : () => {}
      return () => {
        controller.abort()
        unsubConflict()
      }
    }, [conflictMonitor])

    const readWithTransientRetry = React.useCallback(
      async <T,>(
        readFn: (signal: AbortSignal) => Promise<ApiResult<T>>,
      ): Promise<ApiResult<T>> => {
        const { signal } = view.current!
        let res = await readFn(signal)
        if (
          !res.ok &&
          (res.status === 409 || res.status === 503 || res.failure?.code === 'stale')
        ) {
          await waitForRetry(140, signal)
          if (!signal.aborted) res = await readFn(signal)
        }
        return res
      },
      [],
    )

    const refreshMemory = React.useCallback(
      async (sessionId?: string | null) => {
        const run = ++memoryRead.current
        const { signal } = view.current!
        if (signal.aborted) return
        const sid = sessionId ?? store.getSnapshot().lastActiveSessionId
        const [globalRes, projectRes] = await Promise.all([
          readWithTransientRetry(s => api.memory({ op: 'read', scope: 'global' }, s)),
          sid
            ? readWithTransientRetry(s => api.memory({ op: 'read', scope: 'project', sessionId: sid }, s))
            : Promise.resolve(null),
        ])

        if (signal.aborted || memoryRead.current !== run || sid !== store.getSnapshot().lastActiveSessionId) return
        if (globalRes.ok) {
          setGlobalMemory({
            status: 'ready',
            cards: globalRes.data.cards,
            historySessionIds: [],
            availableHistorySessions: [],
          })
        } else {
          setGlobalMemory({
            status: 'error',
            cards: [],
            historySessionIds: [],
            availableHistorySessions: [],
          })
        }

        if (!sid) {
          setProjectMemory({
            status: 'no_session',
            cards: [],
            historySessionIds: [],
            availableHistorySessions: [],
          })
          setSelectedHistoryIds([])
        } else if (projectRes && projectRes.ok) {
          const allowlist = projectRes.data.historySessionIds ?? []
          setProjectMemory({
            status: 'ready',
            cards: projectRes.data.cards,
            historySessionIds: allowlist,
            availableHistorySessions: projectRes.data.availableHistorySessions ?? [],
          })
          setSelectedHistoryIds(allowlist)
        } else {
          setProjectMemory({
            status: projectRes?.failure?.code === 'unavailable' ? 'unavailable' : 'error',
            cards: [],
            historySessionIds: [],
            availableHistorySessions: [],
          })
          setSelectedHistoryIds([])
        }
      },
      [api, readWithTransientRetry, store],
    )

    const refreshStats = React.useCallback(async () => {
      const run = ++statsRead.current
      const { signal } = view.current!
      if (signal.aborted) return
      setStatsState(prev => ({ ...prev, loading: true, error: false }))
      const res = await readWithTransientRetry(s => api.stats('read', s))
      if (signal.aborted || statsRead.current !== run) return
      if (res.ok) {
        setStatsState({ loading: false, data: res.data, error: false })
      } else {
        setStatsState(prev => ({ ...prev, loading: false, error: true }))
      }
    }, [api, readWithTransientRetry])

    const loadAll = React.useCallback(async () => {
      const run = ++modelRead.current
      const { signal } = view.current!
      if (signal.aborted) return
      const sid = store.getSnapshot().lastActiveSessionId ?? undefined
      setModelsState({ current: null, choices: [], loading: true, error: false })
      void conflictMonitor?.refresh().catch(() => {})
      const [, modelsRes] = await Promise.all([
        store.refreshSettings(true),
        readWithTransientRetry(s => api.fetchModels(sid, s)),
        refreshMemory(sid),
        refreshStats(),
      ])
      if (signal.aborted || modelRead.current !== run) return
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
    }, [api, conflictMonitor, readWithTransientRetry, refreshMemory, refreshStats, store])

    React.useEffect(() => {
      void loadAll()
    }, [loadAll, storeSnap.lastActiveSessionId])

    const settings = storeSnap.settings
    const config = settings?.config
    const canEditLine = settings?.canEditLine ?? false
    const currentModel = modelsState.current
    const activeSessionId = storeSnap.lastActiveSessionId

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
      setLimitsForm({
        maxGlobalRules: String(config.local.maxGlobalRules),
        maxProjectRules: String(config.local.maxProjectRules),
      })
      setBudgetForm(budgetToFormValues(config.local.budget))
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

    // Focus active shortcut recorder button so Tab/Escape/arrows route directly into capture.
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
        const res = await store.writeSection('line', nextLine, settings?.policyRev)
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

    const writeLocalConfig = async (
      nextLocal: DraftAheadConfig['local'],
      opts?: { readonly refreshAfterStats?: boolean; readonly refreshAfterMemory?: boolean },
    ) => {
      if (!config || busy) return false
      setBusy(true)
      setBanner(null)
      try {
        const res = await store.writeSection('local', nextLocal, settings?.policyRev)
        if (!res.ok) {
          reportWriteFailure(res.stale, res.failure?.code)
          return false
        }
        if (opts?.refreshAfterStats) {
          await refreshStats()
        }
        if (opts?.refreshAfterMemory) {
          await refreshMemory()
        }
        setBanner({ kind: 'info', text: t('status.saved') })
        return true
      } finally {
        setBusy(false)
      }
    }

    const writePrivacyConfig = async (
      nextPrivacy: DraftAheadConfig['privacy'],
      opts?: { readonly refreshAfterMemory?: boolean },
    ) => {
      if (!config || busy) return false
      setBusy(true)
      setBanner(null)
      try {
        const res = await store.writeSection('privacy', nextPrivacy, settings?.policyRev)
        if (!res.ok) {
          reportWriteFailure(res.stale, res.failure?.code)
          return false
        }
        if (opts?.refreshAfterMemory) {
          await refreshMemory()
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

    // Section 3: Personalization handlers
    const currentMemoryState = memoryTab === 'global' ? globalMemory : projectMemory
    const currentScopeMaxRules = config
      ? memoryTab === 'global'
        ? config.local.maxGlobalRules
        : config.local.maxProjectRules
      : LIMITS.rulesPerScope

    const applyMemorySnapshot = (scope: MemoryScopeTab, snap: {
      policyRev: string
      cards: MemoryCard[]
      historySessionIds?: string[]
      availableHistorySessions?: HistorySessionSummary[]
    }) => {
      store.syncPolicyRev(snap.policyRev)
      if (scope === 'global') {
        setGlobalMemory({
          status: 'ready',
          cards: snap.cards,
          historySessionIds: [],
          availableHistorySessions: [],
        })
      } else {
        const allowlist = snap.historySessionIds ?? projectMemory.historySessionIds
        const available = snap.availableHistorySessions ?? projectMemory.availableHistorySessions
        setProjectMemory({
          status: 'ready',
          cards: snap.cards,
          historySessionIds: allowlist,
          availableHistorySessions: available,
        })
        setSelectedHistoryIds([...allowlist])
      }
    }

    const mutateMemory = (request: Parameters<DraftAheadClientApi['memory']>[0]) =>
      api.memory(request, view.current!.signal)

    const runMemoryMutation = async (
      scope: MemoryScopeTab | 'all',
      execute: (policyRev: string) => ReturnType<DraftAheadClientApi['memory']>,
      successText?: string,
    ): Promise<boolean> => {
      const { signal } = view.current!
      if (!settings || busy || signal.aborted || store.getSnapshot().lastActiveSessionId !== activeSessionId) return false
      setBusy(true)
      setBanner(null)
      setMemoryError(null)
      try {
        const res = await execute(settings.policyRev)
        if (signal.aborted) return false
        if (!res.ok) {
          if (res.failure?.code === 'stale') {
            await loadAll()
            reportWriteFailure(true, 'stale')
          } else {
            reportWriteFailure(false, res.failure?.code)
          }
          return false
        }
        if (store.getSnapshot().settings?.policyRev !== settings.policyRev) {
          await loadAll()
          return true
        }
        memoryRead.current++
        if (scope === 'all') {
          store.syncPolicyRev(res.data.policyRev)
          setGlobalMemory({
            status: 'ready',
            cards: [],
            historySessionIds: [],
            availableHistorySessions: [],
          })
          await refreshMemory()
        } else {
          applyMemorySnapshot(scope, res.data)
        }
        setBanner({ kind: 'info', text: successText ?? t('status.saved') })
        return true
      } finally {
        setBusy(false)
      }
    }

    const handleAddManualRule = async () => {
      if (!config || config.privacy.mode === 'strict' || busy) return
      if (memoryTab === 'project' && (!activeSessionId || projectMemory.status !== 'ready')) return
      const validation = validateManualRuleInput(newRuleText, {
        currentCount: currentMemoryState.cards.length,
        maxRules: currentScopeMaxRules,
        isEdit: false,
      })
      if (!validation.ok) {
        setMemoryError(
          t(`memory.err.${validation.error}`, { limit: currentScopeMaxRules }),
        )
        return
      }
      const ok = await runMemoryMutation(memoryTab, policyRev =>
        memoryTab === 'project' && activeSessionId
          ? mutateMemory({
              op: 'save',
              scope: 'project',
              sessionId: activeSessionId,
              policyRev,
              rule: validation.rule,
              enabled: true,
            })
          : mutateMemory({
              op: 'save',
              scope: 'global',
              policyRev,
              rule: validation.rule,
              enabled: true,
            }),
      )
      if (ok) {
        setNewRuleText('')
      }
    }

    const handleToggleCardEnabled = async (card: MemoryCard, enabled: boolean) => {
      if (!config || config.privacy.mode === 'strict' || busy) return
      if (card.scope === 'project' && !activeSessionId) return
      await runMemoryMutation(card.scope, policyRev =>
        card.scope === 'project' && activeSessionId
          ? mutateMemory({
              op: 'save',
              scope: 'project',
              sessionId: activeSessionId,
              policyRev,
              id: card.id,
              rule: card.rule,
              enabled,
            })
          : mutateMemory({
              op: 'save',
              scope: 'global',
              policyRev,
              id: card.id,
              rule: card.rule,
              enabled,
            }),
      )
    }

    const handleSaveEditedCard = async (card: MemoryCard) => {
      if (!config || config.privacy.mode === 'strict' || busy) return
      if (card.scope === 'project' && !activeSessionId) return
      const validation = validateManualRuleInput(editingRuleText, {
        currentCount: currentMemoryState.cards.length,
        maxRules: currentScopeMaxRules,
        isEdit: true,
      })
      if (!validation.ok) {
        setMemoryError(
          t(`memory.err.${validation.error}`, { limit: currentScopeMaxRules }),
        )
        return
      }
      const ok = await runMemoryMutation(card.scope, policyRev =>
        card.scope === 'project' && activeSessionId
          ? mutateMemory({
              op: 'save',
              scope: 'project',
              sessionId: activeSessionId,
              policyRev,
              id: card.id,
              rule: validation.rule,
              enabled: card.enabled,
            })
          : mutateMemory({
              op: 'save',
              scope: 'global',
              policyRev,
              id: card.id,
              rule: validation.rule,
              enabled: card.enabled,
            }),
      )
      if (ok) {
        setEditingCardId(null)
        setEditingRuleText('')
      }
    }

    const handleDeleteCard = async (card: MemoryCard) => {
      if (!config || busy) return
      if (card.scope === 'project' && !activeSessionId) return
      if (editingCardId === card.id) {
        setEditingCardId(null)
        setEditingRuleText('')
      }
      await runMemoryMutation(card.scope, policyRev =>
        card.scope === 'project' && activeSessionId
          ? mutateMemory({
              op: 'delete',
              scope: 'project',
              sessionId: activeSessionId,
              policyRev,
              id: card.id,
            })
          : mutateMemory({
              op: 'delete',
              scope: 'global',
              policyRev,
              id: card.id,
            }),
      )
    }

    const handleSaveRuleLimits = async () => {
      if (!config || busy) return
      const maxGlobalRules = Number(limitsForm.maxGlobalRules.trim())
      const maxProjectRules = Number(limitsForm.maxProjectRules.trim())
      if (
        !Number.isSafeInteger(maxGlobalRules) ||
        maxGlobalRules <= 0 ||
        !Number.isSafeInteger(maxProjectRules) ||
        maxProjectRules <= 0
      ) {
        setBanner({ kind: 'error', text: t('memory.limits.invalid') })
        return
      }
      await writeLocalConfig(
        {
          ...config.local,
          maxGlobalRules,
          maxProjectRules,
        },
        { refreshAfterMemory: true },
      )
    }

    const handleClearCurrentScope = async () => {
      if (!config || busy) return
      if (memoryTab === 'project' && (!activeSessionId || projectMemory.status !== 'ready')) return
      setConfirmClear(null)
      await runMemoryMutation(memoryTab, policyRev =>
        memoryTab === 'project' && activeSessionId
          ? mutateMemory({ op: 'clear', scope: 'project', sessionId: activeSessionId, policyRev })
          : mutateMemory({ op: 'clear', scope: 'global', policyRev }),
      )
    }

    const handleClearAllMemory = async () => {
      if (!config || busy) return
      setConfirmClear(null)
      await runMemoryMutation('all', policyRev => mutateMemory({ op: 'clear_all', policyRev }))
    }

    // Section 4: Shortcuts handlers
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

      const nextShortcuts: DraftAheadConfig['local']['shortcuts'] = {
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
      const nextShortcuts: DraftAheadConfig['local']['shortcuts'] = {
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
      const nextShortcuts: DraftAheadConfig['local']['shortcuts'] = {
        ...config.local.shortcuts,
        [selectedPlatform]: { ...DEFAULT_SHORTCUTS[selectedPlatform] },
      }
      await writeLocalConfig({ ...config.local, shortcuts: nextShortcuts })
    }

    // Section 5: Usage & Budget handlers
    const handleSaveBudget = async () => {
      if (!config || busy) return
      const parsed = parseBudgetFormValues(budgetForm)
      if (!parsed.ok) {
        setBudgetError(t(`usage.budget.err.${parsed.error}`))
        return
      }
      setBudgetError(null)
      await writeLocalConfig(
        {
          ...config.local,
          budget: parsed.budget,
        },
        { refreshAfterStats: true },
      )
    }

    const handleDisableBudget = async () => {
      if (!config || busy) return
      setBudgetError(null)
      await writeLocalConfig(
        {
          ...config.local,
          budget: null,
        },
        { refreshAfterStats: true },
      )
    }

    const handleClearDisplayStats = async () => {
      if (busy) return
      setConfirmClear(null)
      setBusy(true)
      setBanner(null)
      try {
        const res = await api.stats('clear', view.current!.signal)
        if (!res.ok) {
          reportWriteFailure(false, res.failure?.code)
          return
        }
        statsRead.current++
        setStatsState({ loading: false, data: res.data, error: false })
        setBanner({ kind: 'info', text: t('usage.statsClear.done') })
      } finally {
        setBusy(false)
      }
    }

    // Section 6: Privacy & Data handlers
    const handleSelectPrivacyMode = async (mode: PrivacyMode) => {
      if (!config || config.privacy.mode === mode || busy) return
      const nextPrivacy = buildPrivacyForMode(config.privacy, mode)
      await writePrivacyConfig(nextPrivacy, { refreshAfterMemory: true })
    }

    const handleTogglePermission = async (perm: PermissionKey, checked: boolean) => {
      if (!config || busy) return
      if (config.privacy.mode === 'strict' && perm !== 'sessionContext') return
      const nextPrivacy: DraftAheadConfig['privacy'] =
        config.privacy.mode === 'strict'
          ? {
              ...config.privacy,
              permissions: {
                ...config.privacy.permissions,
                sessionContext: checked,
              },
            }
          : {
              ...config.privacy,
              permissions: {
                ...config.privacy.permissions,
                [perm]: checked,
              },
            }
      await writePrivacyConfig(nextPrivacy)
    }

    const handleToggleHistorySelection = (id: string, checked: boolean) => {
      setSelectedHistoryIds(prev => {
        if (checked) return prev.includes(id) ? prev : [...prev, id]
        return prev.filter(item => item !== id)
      })
    }

    const handleSaveHistoryAllowlist = async () => {
      if (!config || config.privacy.mode === 'strict' || !activeSessionId || projectMemory.status !== 'ready' || busy) {
        return
      }
      await runMemoryMutation(
        'project',
        policyRev =>
          mutateMemory({
            op: 'authorize_history',
            policyRev,
            sessionId: activeSessionId,
            historySessionIds: selectedHistoryIds,
          }),
        t('privacy.history.saved'),
      )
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

    const activePeriodStats = statsState.data ? statsState.data[statsPeriod] : null
    const unknownText = t('usage.unknown')
    const tokenTotals = activePeriodStats ? computeTokenTotals(activePeriodStats.usage) : null
    const formattedCost = activePeriodStats ? formatCostValue(activePeriodStats.cost) : null
    const acceptanceSummary = activePeriodStats
      ? computeAcceptanceSummary(activePeriodStats.outcomes)
      : null

    const projectTabBlocked =
      memoryTab === 'project' && (!activeSessionId || projectMemory.status !== 'ready')

    return (
      <div className="draftahead-settings" data-draftahead-settings="true">
        <div className="draftahead-settings-header">
          <div>
            <h2 className="draftahead-settings-title">{t('header.title')}</h2>
            <p className="draftahead-settings-subtitle">{t('header.subtitle')}</p>
          </div>
          <button
            type="button"
            className="draftahead-btn"
            disabled={busy || storeSnap.loading}
            onClick={() => void loadAll()}
          >
            {t('model.refresh')}
          </button>
        </div>

        {/* Read-Only Competing Plugin Conflict Detection Banner */}
        {showConflictBanner && conflictKind !== 'none' && (
          <section
            className={`draftahead-card ${
              conflictKind === 'active_coexistence' ? 'draftahead-card-warn' : 'draftahead-card-notice'
            }`}
            role="status"
            data-draftahead-conflict-banner={conflictKind}
          >
            <h3 className="draftahead-card-title">{t(`conflict.banner.title.${conflictKind}`)}</h3>
            <p className="draftahead-card-desc">{t(`conflict.banner.body.${conflictKind}`)}</p>
            {conflictEvidence.length > 0 && (
              <div className="draftahead-pill-list">
                {conflictEvidence.map((item, idx) => (
                  <span key={`${item.source}:${item.label}:${idx}`} className="draftahead-badge">
                    {`${t('conflict.evidence.label')} (${item.source}): ${item.label}${
                      item.detail ? ` · ${item.detail}` : ''
                    }`}
                  </span>
                ))}
              </div>
            )}
            <div className="draftahead-row-wrap">
              {config?.line.enabled && (
                <button
                  type="button"
                  className="draftahead-btn"
                  disabled={!canEditLine || busy}
                  data-draftahead-conflict-disable="true"
                  onClick={() => void writeLinePatch({ enabled: false })}
                >
                  {canEditLine
                    ? t('conflict.action.disableSelf')
                    : t('conflict.action.disableSelfReadOnly')}
                </button>
              )}
              <button
                type="button"
                className="draftahead-btn"
                data-draftahead-conflict-ignore="true"
                onClick={() => conflictMonitor?.dismiss()}
              >
                {t('conflict.action.ignore')}
              </button>
            </div>
          </section>
        )}

        {banner && (
          <div
            role="status"
            className={`draftahead-feedback ${banner.kind === 'error' ? 'draftahead-feedback-error' : ''}`}
            data-draftahead-feedback={banner.kind}
          >
            {banner.text}
          </div>
        )}

        {!settings && storeSnap.loading && (
          <div className="draftahead-card">
            <p className="draftahead-card-desc">{t('status.loading')}</p>
          </div>
        )}

        {!settings && !storeSnap.loading && storeSnap.error && (
          <div className="draftahead-card draftahead-card-warn" role="alert">
            <p className="draftahead-card-desc">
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
              <section className="draftahead-card draftahead-card-notice" data-draftahead-onboarding="true">
                <h3 className="draftahead-card-title">{t('onboarding.title')}</h3>
                <p className="draftahead-card-desc">{t('onboarding.desc')}</p>
                <div>
                  {activeTargetModel ? (
                    <button
                      type="button"
                      className="draftahead-btn draftahead-btn-primary"
                      disabled={busy}
                      data-draftahead-onboarding-cta="true"
                      onClick={() => void handleOneClickEnable()}
                    >
                      {busy
                        ? t('onboarding.busy')
                        : canEditLine
                          ? t('onboarding.cta', { provider: activeTargetModel.provider })
                          : t('onboarding.cta.readOnlyLine', { provider: activeTargetModel.provider })}
                    </button>
                  ) : (
                    <span className="draftahead-row-desc">{t('onboarding.cta.noSession')}</span>
                  )}
                </div>
              </section>
            )}

            {/* Read-only Loader Line Banner */}
            {!canEditLine && (
              <section className="draftahead-card draftahead-card-warn" data-draftahead-readonly-line="true">
                <h3 className="draftahead-card-title">{t('readonly.banner.title')}</h3>
                <p className="draftahead-card-desc">{t('readonly.banner.body')}</p>
              </section>
            )}

            {/* Section 1: General */}
            <section className="draftahead-card" data-draftahead-section="general">
              <h3 className="draftahead-card-title">{t('section.general')}</h3>

              <label className="draftahead-row">
                <span className="draftahead-row-meta">
                  <span className="draftahead-row-label">
                    {t('switch.enabled.label')}
                    {!canEditLine && <span className="draftahead-badge">{t('readonly.badge')}</span>}
                  </span>
                  <span className="draftahead-row-desc">{t('switch.enabled.desc')}</span>
                </span>
                <input
                  type="checkbox"
                  className="draftahead-switch"
                  data-draftahead-toggle="enabled"
                  checked={config.line.enabled}
                  disabled={!canEditLine || busy}
                  onChange={e => void writeLinePatch({ enabled: e.target.checked })}
                />
              </label>

              <div className="draftahead-divider" />

              <label className="draftahead-row">
                <span className="draftahead-row-meta">
                  <span className="draftahead-row-label">
                    {t('switch.nextMessage.label')}
                    {!canEditLine && <span className="draftahead-badge">{t('readonly.badge')}</span>}
                  </span>
                  <span className="draftahead-row-desc">{t('switch.nextMessage.desc')}</span>
                </span>
                <input
                  type="checkbox"
                  className="draftahead-switch"
                  data-draftahead-toggle="nextMessage"
                  checked={config.line.nextMessage}
                  disabled={!canEditLine || busy}
                  onChange={e => void writeLinePatch({ nextMessage: e.target.checked })}
                />
              </label>

              <div className="draftahead-divider" />

              <label className="draftahead-row">
                <span className="draftahead-row-meta">
                  <span className="draftahead-row-label">
                    {t('switch.draftContinuation.label')}
                    {!canEditLine && <span className="draftahead-badge">{t('readonly.badge')}</span>}
                  </span>
                  <span className="draftahead-row-desc">{t('switch.draftContinuation.desc')}</span>
                </span>
                <input
                  type="checkbox"
                  className="draftahead-switch"
                  data-draftahead-toggle="draftContinuation"
                  checked={config.line.draftContinuation}
                  disabled={!canEditLine || busy}
                  onChange={e => void writeLinePatch({ draftContinuation: e.target.checked })}
                />
              </label>

              {config.line.draftContinuation && !config.privacy.permissions.draft && (
                <div className="draftahead-inline-note" data-draftahead-draft-hint="need-permission">
                  <span>
                    {isStrictMode
                      ? t('switch.draftPairHint.strictLocked')
                      : t('switch.draftPairHint.needPermission')}
                  </span>
                  {!isStrictMode && (
                    <button
                      type="button"
                      className="draftahead-btn draftahead-btn-sm"
                      disabled={busy}
                      data-draftahead-grant-draft-now="true"
                      onClick={() => void handleTogglePermission('draft', true)}
                    >
                      {t('switch.draftPairHint.grantNow')}
                    </button>
                  )}
                </div>
              )}
              {!config.line.draftContinuation && config.privacy.permissions.draft && (
                <div className="draftahead-inline-note" data-draftahead-draft-hint="need-feature">
                  {t('switch.draftPairHint.needFeature')}
                </div>
              )}

              <div className="draftahead-divider" />

              <div className="draftahead-row">
                <div className="draftahead-row-meta">
                  <span className="draftahead-row-label">
                    {t('general.maxCandidates.label')}
                    {!canEditLine && <span className="draftahead-badge">{t('readonly.badge')}</span>}
                  </span>
                  <span className="draftahead-row-desc">{t('general.maxCandidates.desc')}</span>
                </div>
                <div className="draftahead-segmented">
                  {CANDIDATE_COUNTS.map(count => (
                    <button
                      key={count}
                      type="button"
                      className={`draftahead-btn ${
                        config.line.maxCandidates === count ? 'draftahead-btn-active' : ''
                      }`}
                      data-draftahead-max-candidates={count}
                      disabled={!canEditLine || busy}
                      onClick={() => void writeLinePatch({ maxCandidates: count })}
                    >
                      {count}
                    </button>
                  ))}
                </div>
              </div>

              <details className="draftahead-details">
                <summary className="draftahead-details-summary">{t('general.advanced.summary')}</summary>
                <div className="draftahead-details-body">
                  <div className="draftahead-row">
                    <div className="draftahead-row-meta">
                      <label className="draftahead-row-label" htmlFor="draftahead-debounce-ms">
                        {t('general.debounceMs.label')}
                        {!canEditLine && <span className="draftahead-badge">{t('readonly.badge')}</span>}
                      </label>
                      <span className="draftahead-row-desc">{t('general.debounceMs.desc')}</span>
                    </div>
                    <div className="draftahead-row-wrap">
                      <input
                        id="draftahead-debounce-ms"
                        type="number"
                        min={1}
                        step={50}
                        className="draftahead-input draftahead-input-sm"
                        data-draftahead-input="debounceMs"
                        value={debounceInput}
                        disabled={!canEditLine || busy}
                        onChange={e => setDebounceInput(e.target.value)}
                      />
                      <button
                        type="button"
                        className="draftahead-btn"
                        data-draftahead-save="debounceMs"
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
            <section className="draftahead-card" data-draftahead-section="models">
              <h3 className="draftahead-card-title">{t('section.model')}</h3>

              <div className="draftahead-row">
                <div className="draftahead-row-meta">
                  <span className="draftahead-row-label">
                    {t('model.route.label')}
                    {!canEditLine && <span className="draftahead-badge">{t('readonly.badge')}</span>}
                  </span>
                  <span className="draftahead-row-desc">{t('model.route.desc')}</span>
                </div>
                <div className="draftahead-segmented">
                  <button
                    type="button"
                    className={`draftahead-btn ${
                      config.line.route.kind === 'follow_session' ? 'draftahead-btn-active' : ''
                    }`}
                    data-draftahead-route-kind="follow_session"
                    disabled={!canEditLine || busy}
                    onClick={() => void handleRouteKindChange('follow_session')}
                  >
                    {t('model.route.follow')}
                  </button>
                  <button
                    type="button"
                    className={`draftahead-btn ${
                      config.line.route.kind === 'fixed' ? 'draftahead-btn-active' : ''
                    }`}
                    data-draftahead-route-kind="fixed"
                    disabled={!canEditLine || busy || modelsState.choices.length === 0}
                    onClick={() => void handleRouteKindChange('fixed')}
                  >
                    {t('model.route.fixed')}
                  </button>
                </div>
              </div>

              {config.line.route.kind === 'fixed' && (
                <div className="draftahead-row-wrap" data-draftahead-fixed-route-picker="true">
                  {modelsState.choices.length > 0 ? (
                    <select
                      aria-label={t('model.fixed.selectLabel')}
                      className="draftahead-select"
                      data-draftahead-select="fixedModel"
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
                    <span className="draftahead-row-desc">{t('model.fixed.empty')}</span>
                  )}
                </div>
              )}

              <div className="draftahead-divider" />

              <div className="draftahead-row">
                <div className="draftahead-row-meta">
                  <span className="draftahead-row-label">
                    {config.line.route.kind === 'fixed'
                      ? t('model.current.label.fixed')
                      : t('model.current.label.follow')}
                  </span>
                  {activeTargetModel ? (
                    <span className="draftahead-row-desc" data-draftahead-current-model="true">
                      {`${t('model.provider')}: ${activeTargetModel.provider} · ${t('model.id')}: ${
                        activeTargetModel.label ?? activeTargetModel.model
                      }`}
                    </span>
                  ) : (
                    <span className="draftahead-row-desc">{t('model.current.none')}</span>
                  )}
                </div>

                {activeTargetModel && (
                  <div className="draftahead-pill-list">
                    <span
                      className={`draftahead-badge ${
                        activeTargetModel.reasoningOff === 'unconfirmed'
                          ? 'draftahead-badge-warn'
                          : 'draftahead-badge-ok'
                      }`}
                      data-draftahead-reasoning-status={activeTargetModel.reasoningOff}
                    >
                      {t(`model.reasoning.${activeTargetModel.reasoningOff}`)}
                    </span>
                    <span
                      className={`draftahead-badge ${
                        authorizedProviders.includes(activeTargetModel.provider)
                          ? 'draftahead-badge-ok'
                          : 'draftahead-badge-warn'
                      }`}
                    >
                      {authorizedProviders.includes(activeTargetModel.provider)
                        ? t('model.authorized')
                        : t('model.unauthorized')}
                    </span>
                  </div>
                )}
              </div>

              <div className="draftahead-divider" />

              <div className="draftahead-row-meta">
                <span className="draftahead-row-label">
                  {t('model.performance.label')}
                  {!canEditLine && <span className="draftahead-badge">{t('readonly.badge')}</span>}
                </span>
                <span className="draftahead-row-desc">{t('model.performance.desc')}</span>
                <div className="draftahead-perf-grid">
                  {PERFORMANCE_MODES.map(mode => (
                    <button
                      key={mode}
                      type="button"
                      className={`draftahead-perf-card ${
                        config.line.performance === mode ? 'draftahead-perf-card-active' : ''
                      }`}
                      data-draftahead-performance={mode}
                      disabled={!canEditLine || busy}
                      onClick={() => void writeLinePatch({ performance: mode })}
                    >
                      <span className="draftahead-perf-title">{t(`model.perf.${mode}`)}</span>
                      <span className="draftahead-perf-hint">{t(`model.perf.${mode}.hint`)}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Same-Provider Non-Reasoning Fallback Card when target is unconfirmed */}
              {activeTargetModel && activeTargetModel.reasoningOff === 'unconfirmed' && (
                <>
                  <div className="draftahead-divider" />
                  <div className="draftahead-row-meta" data-draftahead-fallback-panel="true">
                    <span className="draftahead-row-label">{t('fallback.title')}</span>
                    <span className="draftahead-row-desc">
                      {t('fallback.desc', {
                        provider: activeTargetModel.provider,
                        model: activeTargetModel.model,
                      })}
                    </span>
                    {currentMapping && (
                      <span className="draftahead-badge draftahead-badge-ok">
                        {t('fallback.currentMapped', { toModel: currentMapping.toModel })}
                      </span>
                    )}
                    {fallbackCandidates.length > 0 ? (
                      <div className="draftahead-row-wrap">
                        <select
                          aria-label={t('fallback.select.label')}
                          className="draftahead-select"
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
                          className="draftahead-btn draftahead-btn-primary"
                          disabled={busy || !selectedFallback}
                          onClick={() => void handleApproveFallback()}
                        >
                          {t('fallback.save')}
                        </button>
                      </div>
                    ) : (
                      <span className="draftahead-row-desc">
                        {t('fallback.noneAvailable', { provider: activeTargetModel.provider })}
                      </span>
                    )}
                  </div>
                </>
              )}

              <details
                className="draftahead-details"
                open={customOpen}
                onToggle={e => setCustomOpen((e.currentTarget as HTMLDetailsElement).open)}
                data-draftahead-custom-details="true"
              >
                <summary className="draftahead-details-summary">{t('model.custom.summary')}</summary>
                <div className="draftahead-details-body">
                  <div className="draftahead-grid-2">
                    <label className="draftahead-field">
                      <span className="draftahead-field-label">{t('model.custom.inputTokens')}</span>
                      <input
                        type="number"
                        min={1}
                        step={100}
                        className="draftahead-input"
                        data-draftahead-input="inputTokens"
                        value={customForm.inputTokens}
                        disabled={busy}
                        onChange={e =>
                          setCustomForm(prev => ({ ...prev, inputTokens: e.target.value }))
                        }
                      />
                    </label>
                    <label className="draftahead-field">
                      <span className="draftahead-field-label">{t('model.custom.outputTokens')}</span>
                      <input
                        type="number"
                        min={1}
                        step={10}
                        className="draftahead-input"
                        data-draftahead-input="outputTokens"
                        value={customForm.outputTokens}
                        disabled={busy}
                        onChange={e =>
                          setCustomForm(prev => ({ ...prev, outputTokens: e.target.value }))
                        }
                      />
                    </label>
                    <label className="draftahead-field">
                      <span className="draftahead-field-label">{t('model.custom.temperature')}</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="null"
                        className="draftahead-input"
                        data-draftahead-input="temperature"
                        value={customForm.temperature}
                        disabled={busy}
                        onChange={e =>
                          setCustomForm(prev => ({ ...prev, temperature: e.target.value }))
                        }
                      />
                    </label>
                    <label className="draftahead-field">
                      <span className="draftahead-field-label">{t('model.custom.timeoutMs')}</span>
                      <input
                        type="number"
                        min={1}
                        max={LIMITS.timeoutMs}
                        step={100}
                        className="draftahead-input"
                        data-draftahead-input="timeoutMs"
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
                      className="draftahead-btn draftahead-btn-primary"
                      data-draftahead-save="custom"
                      disabled={busy}
                      onClick={() => void handleSaveCustomParams()}
                    >
                      {t('model.custom.save')}
                    </button>
                  </div>

                  <div className="draftahead-divider" />
                  <div className="draftahead-row-meta">
                    <span className="draftahead-row-label">{t('fallback.activeList')}</span>
                    {config.privacy.approvedFallbacks.length === 0 ? (
                      <span className="draftahead-row-desc">{t('fallback.activeList.empty')}</span>
                    ) : (
                      <div className="draftahead-pill-list">
                        {config.privacy.approvedFallbacks.map(item => (
                          <span key={`${item.provider}:${item.fromModel}`} className="draftahead-pill">
                            <span>{`${item.provider}: ${item.fromModel} → ${item.toModel}`}</span>
                            <button
                              type="button"
                              className="draftahead-btn draftahead-btn-sm"
                              disabled={busy}
                              onClick={() => void handleRemoveFallback(item.provider, item.fromModel)}
                            >
                              {t('fallback.remove')}
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </details>
            </section>

            {/* Section 3: Personalization */}
            <section className="draftahead-card" data-draftahead-section="personalization">
              <div className="draftahead-row">
                <div className="draftahead-row-meta">
                  <h3 className="draftahead-card-title">{t('section.personalization')}</h3>
                  <p className="draftahead-card-desc">{t('memory.desc')}</p>
                </div>
                <div className="draftahead-segmented" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={memoryTab === 'global'}
                    className={`draftahead-btn ${memoryTab === 'global' ? 'draftahead-btn-active' : ''}`}
                    data-draftahead-memory-tab="global"
                    onClick={() => {
                      setMemoryTab('global')
                      setNewRuleText('')
                      setMemoryError(null)
                      setEditingCardId(null)
                      setConfirmClear(null)
                    }}
                  >
                    {t('memory.tab.global')}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={memoryTab === 'project'}
                    className={`draftahead-btn ${memoryTab === 'project' ? 'draftahead-btn-active' : ''}`}
                    data-draftahead-memory-tab="project"
                    onClick={() => {
                      setMemoryTab('project')
                      setNewRuleText('')
                      setMemoryError(null)
                      setEditingCardId(null)
                      setConfirmClear(null)
                    }}
                  >
                    {t('memory.tab.project')}
                  </button>
                </div>
              </div>

              <label className="draftahead-row">
                <span className="draftahead-row-meta">
                  <span className="draftahead-row-label">{t('memory.learningPaused.label')}</span>
                  <span className="draftahead-row-desc">{t('memory.learningPaused.desc')}</span>
                </span>
                <input
                  type="checkbox"
                  className="draftahead-switch"
                  data-draftahead-toggle="learningPaused"
                  checked={config.local.learningPaused}
                  disabled={busy}
                  onChange={e =>
                    void writeLocalConfig({
                      ...config.local,
                      learningPaused: e.target.checked,
                    })
                  }
                />
              </label>

              <div className="draftahead-divider" />

              {isStrictMode && (
                <div className="draftahead-inline-note" data-draftahead-memory-strict="true">
                  {t('memory.strictLocked')}
                </div>
              )}

              {projectTabBlocked ? (
                <div className="draftahead-inline-info" data-draftahead-memory-project-empty="true">
                  {!activeSessionId
                    ? t('memory.projectEmpty.noSession')
                    : t('memory.projectEmpty.unavailable')}
                </div>
              ) : (
                <>
                  {!isStrictMode &&
                    memoryTab === 'global' &&
                    !config.privacy.permissions.globalPreferences && (
                      <div className="draftahead-inline-info">{t('memory.permOff.global')}</div>
                    )}
                  {!isStrictMode &&
                    memoryTab === 'project' &&
                    !config.privacy.permissions.projectPreferences && (
                      <div className="draftahead-inline-info">{t('memory.permOff.project')}</div>
                    )}

                  <div className="draftahead-row">
                    <span className="draftahead-row-desc">
                      {t('memory.count', {
                        count: currentMemoryState.cards.length,
                        limit: currentScopeMaxRules,
                      })}
                    </span>
                  </div>

                  {!isStrictMode && (
                    <div className="draftahead-row-wrap">
                      <input
                        type="text"
                        className="draftahead-input draftahead-input-grow"
                        data-draftahead-memory-input="new"
                        placeholder={t('memory.add.placeholder')}
                        value={newRuleText}
                        disabled={busy}
                        onChange={e => {
                          setNewRuleText(e.target.value)
                          if (memoryError) setMemoryError(null)
                        }}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            void handleAddManualRule()
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="draftahead-btn draftahead-btn-primary"
                        data-draftahead-memory-add="true"
                        disabled={busy}
                        onClick={() => void handleAddManualRule()}
                      >
                        {t('memory.add.button')}
                      </button>
                    </div>
                  )}

                  {memoryError && (
                    <div
                      role="alert"
                      className="draftahead-feedback draftahead-feedback-error"
                      data-draftahead-memory-error="true"
                    >
                      {memoryError}
                    </div>
                  )}

                  {currentMemoryState.status === 'loading' ? (
                    <span className="draftahead-row-desc">{t('memory.loading')}</span>
                  ) : isStrictMode || currentMemoryState.cards.length === 0 ? (
                    !isStrictMode && (
                      <div className="draftahead-inline-info" data-draftahead-memory-empty="true">
                        {t('memory.empty')}
                      </div>
                    )
                  ) : (
                    <div className="draftahead-memory-list" data-draftahead-memory-list="true">
                      {currentMemoryState.cards.map(card => {
                        const isEditing = editingCardId === card.id
                        return (
                          <div
                            key={card.id}
                            className="draftahead-memory-item"
                            data-draftahead-memory-card={card.id}
                          >
                            <div className="draftahead-row">
                              <div className="draftahead-pill-list">
                                <span className="draftahead-badge">
                                  {t(`memory.source.${card.source}`)}
                                </span>
                                <span
                                  className="draftahead-badge draftahead-badge-ok"
                                  data-draftahead-non-authorizing="true"
                                >
                                  {t('memory.nonAuthorizing')}
                                </span>
                              </div>
                              <div className="draftahead-row-wrap">
                                <input
                                  type="checkbox"
                                  className="draftahead-switch"
                                  aria-label={card.rule}
                                  data-draftahead-memory-card-toggle={card.id}
                                  checked={card.enabled}
                                  disabled={busy || isStrictMode}
                                  onChange={e => void handleToggleCardEnabled(card, e.target.checked)}
                                />
                                {!isEditing && (
                                  <button
                                    type="button"
                                    className="draftahead-btn draftahead-btn-sm"
                                    data-draftahead-memory-card-edit={card.id}
                                    disabled={busy || isStrictMode}
                                    onClick={() => {
                                      setEditingCardId(card.id)
                                      setEditingRuleText(card.rule)
                                      setMemoryError(null)
                                    }}
                                  >
                                    {t('memory.card.edit')}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="draftahead-btn draftahead-btn-sm draftahead-btn-danger"
                                  data-draftahead-memory-card-delete={card.id}
                                  disabled={busy || isStrictMode}
                                  onClick={() => void handleDeleteCard(card)}
                                >
                                  {t('memory.card.delete')}
                                </button>
                              </div>
                            </div>

                            {isEditing ? (
                              <div className="draftahead-row-wrap">
                                <input
                                  type="text"
                                  className="draftahead-input draftahead-input-grow"
                                  data-draftahead-memory-edit-input={card.id}
                                  value={editingRuleText}
                                  disabled={busy}
                                  onChange={e => setEditingRuleText(e.target.value)}
                                />
                                <button
                                  type="button"
                                  className="draftahead-btn draftahead-btn-sm draftahead-btn-primary"
                                  data-draftahead-memory-edit-save={card.id}
                                  disabled={busy}
                                  onClick={() => void handleSaveEditedCard(card)}
                                >
                                  {t('memory.card.save')}
                                </button>
                                <button
                                  type="button"
                                  className="draftahead-btn draftahead-btn-sm"
                                  onClick={() => {
                                    setEditingCardId(null)
                                    setEditingRuleText('')
                                    setMemoryError(null)
                                  }}
                                >
                                  {t('memory.card.cancel')}
                                </button>
                              </div>
                            ) : (
                              <p
                                className={`draftahead-memory-rule ${
                                  card.enabled ? '' : 'draftahead-memory-rule-disabled'
                                }`}
                              >
                                {card.rule}
                              </p>
                            )}

                            {(card.source === 'history' || card.source === 'feedback') && (
                              <details
                                className="draftahead-details draftahead-details-compact"
                                data-draftahead-card-evidence={card.id}
                              >
                                <summary className="draftahead-details-summary">
                                  {t('memory.card.evidenceSummary')}
                                </summary>
                                <div className="draftahead-details-body">
                                  <span className="draftahead-row-desc">
                                    {`${t('memory.card.rationale')}: ${card.rationale}`}
                                  </span>
                                  <span className="draftahead-row-desc">
                                    {`${t('memory.card.evidenceCount')}: ${card.evidence_count} · ${t(
                                      'memory.card.confidence',
                                    )}: ${Math.round(card.confidence * 100)}%`}
                                  </span>
                                </div>
                              </details>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </>
              )}

              <details className="draftahead-details" data-draftahead-personalization-advanced="true">
                <summary className="draftahead-details-summary">{t('memory.advanced.summary')}</summary>
                <div className="draftahead-details-body">
                  <div className="draftahead-grid-2">
                    <label className="draftahead-field">
                      <span className="draftahead-field-label">{t('memory.limits.global')}</span>
                      <input
                        type="number"
                        min={1}
                        className="draftahead-input"
                        data-draftahead-input="maxGlobalRules"
                        value={limitsForm.maxGlobalRules}
                        disabled={busy}
                        onChange={e =>
                          setLimitsForm(prev => ({ ...prev, maxGlobalRules: e.target.value }))
                        }
                      />
                    </label>
                    <label className="draftahead-field">
                      <span className="draftahead-field-label">{t('memory.limits.project')}</span>
                      <input
                        type="number"
                        min={1}
                        className="draftahead-input"
                        data-draftahead-input="maxProjectRules"
                        value={limitsForm.maxProjectRules}
                        disabled={busy}
                        onChange={e =>
                          setLimitsForm(prev => ({ ...prev, maxProjectRules: e.target.value }))
                        }
                      />
                    </label>
                  </div>
                  <div className="draftahead-row-wrap">
                    <button
                      type="button"
                      className="draftahead-btn"
                      data-draftahead-save="ruleLimits"
                      disabled={busy}
                      onClick={() => void handleSaveRuleLimits()}
                    >
                      {t('memory.limits.save')}
                    </button>
                    <button
                      type="button"
                      className="draftahead-btn draftahead-btn-danger"
                      data-draftahead-memory-clear-scope="true"
                      disabled={busy || projectTabBlocked}
                      onClick={() => setConfirmClear('scope')}
                    >
                      {t('memory.clear.scope')}
                    </button>
                    <button
                      type="button"
                      className="draftahead-btn draftahead-btn-danger"
                      data-draftahead-memory-clear-all="true"
                      disabled={busy}
                      onClick={() => setConfirmClear('all')}
                    >
                      {t('memory.clear.all')}
                    </button>
                  </div>

                  {confirmClear === 'scope' && (
                    <div className="draftahead-confirm-box" role="alert">
                      <span>{t('memory.clear.scopeConfirm')}</span>
                      <div className="draftahead-row-wrap">
                        <button
                          type="button"
                          className="draftahead-btn draftahead-btn-sm draftahead-btn-danger"
                          data-draftahead-confirm-clear="scope"
                          disabled={busy}
                          onClick={() => void handleClearCurrentScope()}
                        >
                          {t('memory.clear.confirmBtn')}
                        </button>
                        <button
                          type="button"
                          className="draftahead-btn draftahead-btn-sm"
                          onClick={() => setConfirmClear(null)}
                        >
                          {t('memory.clear.cancelBtn')}
                        </button>
                      </div>
                    </div>
                  )}

                  {confirmClear === 'all' && (
                    <div className="draftahead-confirm-box" role="alert">
                      <span>{t('memory.clear.allConfirm')}</span>
                      <div className="draftahead-row-wrap">
                        <button
                          type="button"
                          className="draftahead-btn draftahead-btn-sm draftahead-btn-danger"
                          data-draftahead-confirm-clear="all"
                          disabled={busy}
                          onClick={() => void handleClearAllMemory()}
                        >
                          {t('memory.clear.confirmBtn')}
                        </button>
                        <button
                          type="button"
                          className="draftahead-btn draftahead-btn-sm"
                          onClick={() => setConfirmClear(null)}
                        >
                          {t('memory.clear.cancelBtn')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </details>
            </section>

            {/* Section 4: Shortcuts */}
            <section className="draftahead-card" data-draftahead-section="shortcuts">
              <div className="draftahead-row">
                <div className="draftahead-row-meta">
                  <h3 className="draftahead-card-title">{t('section.shortcuts')}</h3>
                  <p className="draftahead-card-desc">{t('shortcuts.desc')}</p>
                </div>
                <button
                  type="button"
                  className="draftahead-btn"
                  data-draftahead-shortcuts-reset="true"
                  disabled={busy}
                  onClick={() => void handleResetPlatformShortcuts()}
                >
                  {t('shortcuts.resetPlatform')}
                </button>
              </div>

              <div className="draftahead-segmented" role="tablist">
                {PLATFORMS.map(platform => (
                  <button
                    key={platform}
                    type="button"
                    role="tab"
                    aria-selected={selectedPlatform === platform}
                    className={`draftahead-btn ${
                      selectedPlatform === platform ? 'draftahead-btn-active' : ''
                    }`}
                    data-draftahead-platform-tab={platform}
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
                  className="draftahead-feedback draftahead-feedback-error"
                  data-draftahead-shortcut-error="true"
                >
                  {shortcutError}
                </div>
              )}

              {shortcutAdvisory &&
                (shortcutAdvisory.macosSpaceSwitch ||
                  (shortcutAdvisory.hostConflicts && shortcutAdvisory.hostConflicts.length > 0) ||
                  shortcutAdvisory.hostIssue) && (
                  <div className="draftahead-inline-note" data-draftahead-shortcut-advisory="true">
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

              <div className="draftahead-shortcut-list">
                {ACTIONS.map(action => {
                  const binding = config.local.shortcuts[selectedPlatform][action]
                  const isRecording = recordingAction === action
                  return (
                    <div
                      key={action}
                      className="draftahead-shortcut-row"
                      data-draftahead-shortcut-row={action}
                    >
                      <span className="draftahead-row-label">{t(`shortcuts.action.${action}`)}</span>
                      <div className="draftahead-row-wrap">
                        <span
                          className={`draftahead-keycap ${
                            binding === null ? 'draftahead-keycap-unbound' : ''
                          }`}
                          data-draftahead-shortcut-value={binding ?? 'unbound'}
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
                              className="draftahead-btn draftahead-btn-primary"
                              data-draftahead-shortcut-capture={action}
                              onKeyDown={e => void handleRecordShortcutKey(action, e)}
                            >
                              {t('shortcuts.recording')}
                            </button>
                            <button
                              type="button"
                              className="draftahead-btn"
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
                              className="draftahead-btn"
                              data-draftahead-shortcut-record={action}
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
                              className="draftahead-btn"
                              data-draftahead-shortcut-unbind={action}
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

              <details className="draftahead-details">
                <summary className="draftahead-details-summary">{t('shortcuts.advanced.summary')}</summary>
                <div className="draftahead-details-body">
                  <p className="draftahead-card-desc">{t('shortcuts.advanced.body')}</p>
                </div>
              </details>
            </section>

            {/* Section 5: Usage & Budget */}
            <section className="draftahead-card" data-draftahead-section="usage">
              <div className="draftahead-row">
                <div className="draftahead-row-meta">
                  <h3 className="draftahead-card-title">{t('section.usage')}</h3>
                  <p className="draftahead-card-desc">{t('usage.desc')}</p>
                </div>
                <div className="draftahead-segmented" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={statsPeriod === 'day'}
                    className={`draftahead-btn ${statsPeriod === 'day' ? 'draftahead-btn-active' : ''}`}
                    data-draftahead-stats-period="day"
                    onClick={() => setStatsPeriod('day')}
                  >
                    {t('usage.period.day')}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={statsPeriod === 'month'}
                    className={`draftahead-btn ${statsPeriod === 'month' ? 'draftahead-btn-active' : ''}`}
                    data-draftahead-stats-period="month"
                    onClick={() => setStatsPeriod('month')}
                  >
                    {t('usage.period.month')}
                  </button>
                </div>
              </div>

              {statsState.loading && !activePeriodStats && (
                <span className="draftahead-row-desc">{t('usage.loading')}</span>
              )}
              {!statsState.loading && !activePeriodStats && (
                <div className="draftahead-inline-info">{t('usage.unavailable')}</div>
              )}

              {activePeriodStats && tokenTotals && formattedCost && acceptanceSummary && (
                <>
                  <div className="draftahead-row">
                    <span className="draftahead-row-desc" data-draftahead-stats-period-id={activePeriodStats.period}>
                      {t('usage.periodLabel', { period: activePeriodStats.period })}
                    </span>
                    <div className="draftahead-row-wrap">
                      <span className="draftahead-row-desc">{t('usage.budget.statusLabel')}</span>
                      <span
                        className={budgetBadgeClass(activePeriodStats.budget)}
                        data-draftahead-budget-status={activePeriodStats.budget}
                      >
                        {t(`usage.budget.status.${activePeriodStats.budget}`)}
                      </span>
                    </div>
                  </div>

                  {activePeriodStats.budget === 'unknown' && (
                    <div className="draftahead-inline-note" data-draftahead-budget-note="unknown">
                      {t('usage.budget.note.unknown')}
                    </div>
                  )}
                  {activePeriodStats.budget === 'paused' && (
                    <div className="draftahead-inline-note" data-draftahead-budget-note="paused">
                      {t('usage.budget.note.paused')}
                    </div>
                  )}

                  <div className="draftahead-stat-grid">
                    <div className="draftahead-stat-box">
                      <span className="draftahead-stat-label">{t('usage.metric.requests')}</span>
                      <span className="draftahead-stat-value" data-draftahead-stat="requests">
                        {activePeriodStats.requests.toLocaleString('en-US')}
                      </span>
                    </div>
                    <div className="draftahead-stat-box">
                      <span className="draftahead-stat-label">{t('usage.metric.cost')}</span>
                      <span className="draftahead-stat-value" data-draftahead-stat="cost">
                        {formattedCost.kind === 'unknown'
                          ? unknownText
                          : t('usage.metric.costEstimated', {
                              currency: formattedCost.currency,
                              amount: formattedCost.amountText,
                            })}
                      </span>
                    </div>
                    <div className="draftahead-stat-box">
                      <span className="draftahead-stat-label">{t('usage.metric.acceptanceRate')}</span>
                      <span className="draftahead-stat-value" data-draftahead-stat="acceptanceRate">
                        {acceptanceSummary.rateText ?? unknownText}
                      </span>
                      {acceptanceSummary.decided > 0 && (
                        <span className="draftahead-stat-sub">
                          {t('usage.metric.acceptanceDetail', {
                            accepted: acceptanceSummary.accepted,
                            decided: acceptanceSummary.decided,
                          })}
                        </span>
                      )}
                    </div>
                    <div className="draftahead-stat-box">
                      <span className="draftahead-stat-label">{t('usage.metric.pending')}</span>
                      <span className="draftahead-stat-value" data-draftahead-stat="pending">
                        {activePeriodStats.pending.toLocaleString('en-US')}
                      </span>
                    </div>
                  </div>

                  <div className="draftahead-row-meta">
                    <span className="draftahead-row-label">{t('usage.tokens.title')}</span>
                    <div className="draftahead-grid-3">
                      <div className="draftahead-stat-box">
                        <span className="draftahead-stat-label">{t('usage.tokens.input')}</span>
                        <span className="draftahead-stat-value" data-draftahead-token="inputTokens">
                          {formatTokenReading(activePeriodStats.usage.inputTokens, unknownText)}
                        </span>
                      </div>
                      <div className="draftahead-stat-box">
                        <span className="draftahead-stat-label">{t('usage.tokens.cacheRead')}</span>
                        <span className="draftahead-stat-value" data-draftahead-token="cacheReadTokens">
                          {formatTokenReading(activePeriodStats.usage.cacheReadTokens, unknownText)}
                        </span>
                      </div>
                      <div className="draftahead-stat-box">
                        <span className="draftahead-stat-label">{t('usage.tokens.cacheWrite')}</span>
                        <span className="draftahead-stat-value" data-draftahead-token="cacheWriteTokens">
                          {formatTokenReading(activePeriodStats.usage.cacheWriteTokens, unknownText)}
                        </span>
                      </div>
                      <div className="draftahead-stat-box">
                        <span className="draftahead-stat-label">{t('usage.tokens.output')}</span>
                        <span className="draftahead-stat-value" data-draftahead-token="outputTokens">
                          {formatTokenReading(activePeriodStats.usage.outputTokens, unknownText)}
                        </span>
                      </div>
                      <div className="draftahead-stat-box">
                        <span className="draftahead-stat-label">{t('usage.tokens.totalInput')}</span>
                        <span className="draftahead-stat-value" data-draftahead-token="totalInput">
                          {formatTokenReading(tokenTotals.totalInput, unknownText)}
                        </span>
                      </div>
                      <div className="draftahead-stat-box">
                        <span className="draftahead-stat-label">{t('usage.tokens.total')}</span>
                        <span className="draftahead-stat-value" data-draftahead-token="totalTokens">
                          {formatTokenReading(tokenTotals.totalTokens, unknownText)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="draftahead-row-meta">
                    <span className="draftahead-row-label">{t('usage.outcomes.title')}</span>
                    <div className="draftahead-stat-grid">
                      {OUTCOMES.map(outcome => (
                        <div key={outcome} className="draftahead-stat-box">
                          <span className="draftahead-stat-label">{t(`usage.outcome.${outcome}`)}</span>
                          <span className="draftahead-stat-value" data-draftahead-outcome={outcome}>
                            {activePeriodStats.outcomes[outcome].toLocaleString('en-US')}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}

              <details className="draftahead-details" data-draftahead-usage-advanced="true">
                <summary className="draftahead-details-summary">{t('usage.advanced.summary')}</summary>
                <div className="draftahead-details-body">
                  <div className="draftahead-grid-2">
                    <label className="draftahead-field">
                      <span className="draftahead-field-label">{t('usage.budget.currency')}</span>
                      <input
                        type="text"
                        maxLength={3}
                        placeholder="USD"
                        className="draftahead-input"
                        data-draftahead-budget-input="currency"
                        value={budgetForm.currency}
                        disabled={busy}
                        onChange={e =>
                          setBudgetForm(prev => ({ ...prev, currency: e.target.value.toUpperCase() }))
                        }
                      />
                    </label>
                    <label className="draftahead-field">
                      <span className="draftahead-field-label">{t('usage.budget.alertFraction')}</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="0.8"
                        className="draftahead-input"
                        data-draftahead-budget-input="alertFraction"
                        value={budgetForm.alertFraction}
                        disabled={busy}
                        onChange={e =>
                          setBudgetForm(prev => ({ ...prev, alertFraction: e.target.value }))
                        }
                      />
                    </label>
                  </div>

                  <div className="draftahead-row-meta">
                    <span className="draftahead-row-label">{t('usage.budget.dayTitle')}</span>
                    <div className="draftahead-grid-3">
                      <label className="draftahead-field">
                        <span className="draftahead-field-label">{t('usage.budget.requests')}</span>
                        <input
                          type="number"
                          min={1}
                          step={1}
                          placeholder="null"
                          className="draftahead-input"
                          data-draftahead-budget-input="dayRequests"
                          value={budgetForm.dayRequests}
                          disabled={busy}
                          onChange={e =>
                            setBudgetForm(prev => ({ ...prev, dayRequests: e.target.value }))
                          }
                        />
                      </label>
                      <label className="draftahead-field">
                        <span className="draftahead-field-label">{t('usage.budget.tokens')}</span>
                        <input
                          type="number"
                          min={1}
                          step={1000}
                          placeholder="null"
                          className="draftahead-input"
                          data-draftahead-budget-input="dayTokens"
                          value={budgetForm.dayTokens}
                          disabled={busy}
                          onChange={e =>
                            setBudgetForm(prev => ({ ...prev, dayTokens: e.target.value }))
                          }
                        />
                      </label>
                      <label className="draftahead-field">
                        <span className="draftahead-field-label">{t('usage.budget.amount')}</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          placeholder="null"
                          className="draftahead-input"
                          data-draftahead-budget-input="dayAmount"
                          value={budgetForm.dayAmount}
                          disabled={busy}
                          onChange={e =>
                            setBudgetForm(prev => ({ ...prev, dayAmount: e.target.value }))
                          }
                        />
                      </label>
                    </div>
                  </div>

                  <div className="draftahead-row-meta">
                    <span className="draftahead-row-label">{t('usage.budget.monthTitle')}</span>
                    <div className="draftahead-grid-3">
                      <label className="draftahead-field">
                        <span className="draftahead-field-label">{t('usage.budget.requests')}</span>
                        <input
                          type="number"
                          min={1}
                          step={1}
                          placeholder="null"
                          className="draftahead-input"
                          data-draftahead-budget-input="monthRequests"
                          value={budgetForm.monthRequests}
                          disabled={busy}
                          onChange={e =>
                            setBudgetForm(prev => ({ ...prev, monthRequests: e.target.value }))
                          }
                        />
                      </label>
                      <label className="draftahead-field">
                        <span className="draftahead-field-label">{t('usage.budget.tokens')}</span>
                        <input
                          type="number"
                          min={1}
                          step={1000}
                          placeholder="null"
                          className="draftahead-input"
                          data-draftahead-budget-input="monthTokens"
                          value={budgetForm.monthTokens}
                          disabled={busy}
                          onChange={e =>
                            setBudgetForm(prev => ({ ...prev, monthTokens: e.target.value }))
                          }
                        />
                      </label>
                      <label className="draftahead-field">
                        <span className="draftahead-field-label">{t('usage.budget.amount')}</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          placeholder="null"
                          className="draftahead-input"
                          data-draftahead-budget-input="monthAmount"
                          value={budgetForm.monthAmount}
                          disabled={busy}
                          onChange={e =>
                            setBudgetForm(prev => ({ ...prev, monthAmount: e.target.value }))
                          }
                        />
                      </label>
                    </div>
                  </div>

                  {budgetError && (
                    <div
                      role="alert"
                      className="draftahead-feedback draftahead-feedback-error"
                      data-draftahead-budget-error="true"
                    >
                      {budgetError}
                    </div>
                  )}

                  <div className="draftahead-row-wrap">
                    <button
                      type="button"
                      className="draftahead-btn draftahead-btn-primary"
                      data-draftahead-budget-save="true"
                      disabled={busy}
                      onClick={() => void handleSaveBudget()}
                    >
                      {t('usage.budget.save')}
                    </button>
                    <button
                      type="button"
                      className="draftahead-btn"
                      data-draftahead-budget-disable="true"
                      disabled={busy || config.local.budget === null}
                      onClick={() => void handleDisableBudget()}
                    >
                      {t('usage.budget.disable')}
                    </button>
                  </div>

                  <p className="draftahead-card-desc">{t('usage.budget.boundary')}</p>

                  <div className="draftahead-divider" />

                  <div className="draftahead-row">
                    <div className="draftahead-row-meta">
                      <span className="draftahead-row-label">{t('usage.statsClear.button')}</span>
                      <span className="draftahead-row-desc">{t('usage.statsClear.note')}</span>
                    </div>
                    <button
                      type="button"
                      className="draftahead-btn draftahead-btn-danger"
                      data-draftahead-stats-clear="true"
                      disabled={busy}
                      onClick={() => setConfirmClear('stats')}
                    >
                      {t('usage.statsClear.button')}
                    </button>
                  </div>

                  {confirmClear === 'stats' && (
                    <div className="draftahead-confirm-box" role="alert">
                      <span>{t('usage.statsClear.confirm')}</span>
                      <div className="draftahead-row-wrap">
                        <button
                          type="button"
                          className="draftahead-btn draftahead-btn-sm draftahead-btn-danger"
                          data-draftahead-confirm-clear="stats"
                          disabled={busy}
                          onClick={() => void handleClearDisplayStats()}
                        >
                          {t('memory.clear.confirmBtn')}
                        </button>
                        <button
                          type="button"
                          className="draftahead-btn draftahead-btn-sm"
                          onClick={() => setConfirmClear(null)}
                        >
                          {t('memory.clear.cancelBtn')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </details>
            </section>

            {/* Section 6: Privacy & Data */}
            <section className="draftahead-card" data-draftahead-section="privacy">
              <h3 className="draftahead-card-title">{t('section.privacy')}</h3>

              {/* Pinned Outbound Data Transparency Notice */}
              <div className="draftahead-card draftahead-card-notice" data-draftahead-privacy-notice="true">
                <h4 className="draftahead-card-title">{t('privacy.notice.title')}</h4>
                <p className="draftahead-card-desc">{t('privacy.notice.body')}</p>
              </div>

              {/* Three Privacy Modes (never auto-expands permissions) */}
              <div className="draftahead-row-meta">
                <span className="draftahead-row-label">{t('privacy.mode.label')}</span>
                <span className="draftahead-row-desc">{t('privacy.mode.desc')}</span>
                <div className="draftahead-perf-grid">
                  {PRIVACY_MODES.map(mode => (
                    <button
                      key={mode}
                      type="button"
                      className={`draftahead-perf-card ${
                        config.privacy.mode === mode ? 'draftahead-perf-card-active' : ''
                      }`}
                      data-draftahead-privacy-mode={mode}
                      disabled={busy}
                      onClick={() => void handleSelectPrivacyMode(mode)}
                    >
                      <span className="draftahead-perf-title">{t(`privacy.mode.${mode}`)}</span>
                      <span className="draftahead-perf-hint">{t(`privacy.mode.${mode}.hint`)}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="draftahead-divider" />

              {/* Granular 8-Permission Matrix */}
              <div className="draftahead-row-meta">
                <span className="draftahead-row-label">{t('privacy.perms.title')}</span>
              </div>

              {PERMISSION_KEYS.map((perm, idx) => {
                const locked = isStrictMode && perm !== 'sessionContext'
                return (
                  <React.Fragment key={perm}>
                    {idx > 0 && <div className="draftahead-divider" />}
                    <label className="draftahead-row">
                      <span className="draftahead-row-meta">
                        <span className="draftahead-row-label">
                          {t(`privacy.perm.${perm}.label`)}
                          {locked && (
                            <span className="draftahead-badge draftahead-badge-warn">
                              {t('privacy.perm.strictLocked')}
                            </span>
                          )}
                        </span>
                        <span className="draftahead-row-desc">{t(`privacy.perm.${perm}.desc`)}</span>
                      </span>
                      <input
                        type="checkbox"
                        className="draftahead-switch"
                        data-draftahead-perm={perm}
                        checked={config.privacy.permissions[perm]}
                        disabled={locked || busy}
                        onChange={e => void handleTogglePermission(perm, e.target.checked)}
                      />
                    </label>
                  </React.Fragment>
                )
              })}

              <div className="draftahead-divider" />

              {/* Authorized Providers */}
              <div className="draftahead-row-meta">
                <span className="draftahead-row-label">{t('model.providers.title')}</span>
                {authorizedProviders.length === 0 ? (
                  <span className="draftahead-row-desc">{t('model.providers.empty')}</span>
                ) : (
                  <div className="draftahead-pill-list">
                    {authorizedProviders.map(provider => (
                      <span key={provider} className="draftahead-pill">
                        <span>{provider}</span>
                        <button
                          type="button"
                          className="draftahead-btn draftahead-btn-sm"
                          data-draftahead-revoke-provider={provider}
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
                <div className="draftahead-row-meta">
                  <span className="draftahead-row-label">{t('model.providers.available')}</span>
                  <div className="draftahead-pill-list">
                    {unauthorizedProviders.map(provider => (
                      <button
                        key={provider}
                        type="button"
                        className="draftahead-btn"
                        disabled={busy}
                        data-draftahead-authorize-provider={provider}
                        onClick={() => void handleAuthorizeProvider(provider, true)}
                      >
                        {t('model.providers.authorize', { provider })}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {config.privacy.approvedFallbacks.length > 0 && (
                <>
                  <div className="draftahead-divider" />
                  <div className="draftahead-row-meta">
                    <span className="draftahead-row-label">{t('fallback.activeList')}</span>
                    <div className="draftahead-pill-list">
                      {config.privacy.approvedFallbacks.map(item => (
                        <span key={`${item.provider}:${item.fromModel}`} className="draftahead-pill">
                          <span>{`${item.provider}: ${item.fromModel} → ${item.toModel}`}</span>
                          <button
                            type="button"
                            className="draftahead-btn draftahead-btn-sm"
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

              {/* Collapsible Advanced: Same-Workspace History Allowlist + Storage Overview */}
              <details className="draftahead-details" data-draftahead-privacy-advanced="true">
                <summary className="draftahead-details-summary">{t('privacy.advanced.summary')}</summary>
                <div className="draftahead-details-body">
                  <div className="draftahead-row-meta" data-draftahead-history-allowlist="true">
                    <span className="draftahead-row-label">{t('privacy.history.title')}</span>
                    <span className="draftahead-row-desc">{t('privacy.history.desc')}</span>

                    {!activeSessionId ? (
                      <div className="draftahead-inline-info" data-draftahead-history-empty="no-session">
                        {t('privacy.history.emptyNoSession')}
                      </div>
                    ) : projectMemory.status !== 'ready' ? (
                      <div className="draftahead-inline-info" data-draftahead-history-empty="unavailable">
                        {t('privacy.history.emptyUnavailable')}
                      </div>
                    ) : isStrictMode ? (
                      <div className="draftahead-inline-note" data-draftahead-history-strict="true">
                        {t('privacy.history.strictLocked')}
                      </div>
                    ) : projectMemory.availableHistorySessions.length === 0 ? (
                      <div className="draftahead-inline-info" data-draftahead-history-empty="none">
                        {t('privacy.history.noneInWorkspace')}
                      </div>
                    ) : (
                      <>
                        <div className="draftahead-history-list">
                          {projectMemory.availableHistorySessions.map(item => {
                            const checked = selectedHistoryIds.includes(item.id)
                            return (
                              <label
                                key={item.id}
                                className="draftahead-history-row"
                                data-draftahead-history-item={item.id}
                              >
                                <input
                                  type="checkbox"
                                  className="draftahead-switch"
                                  checked={checked}
                                  disabled={busy}
                                  onChange={e =>
                                    handleToggleHistorySelection(item.id, e.target.checked)
                                  }
                                />
                                <span className="draftahead-row-meta">
                                  <span className="draftahead-row-label">
                                    {item.title ? item.title : <span className="draftahead-mono">{item.id}</span>}
                                  </span>
                                  {(item.title || item.updatedAt) && (
                                    <span className="draftahead-row-desc">
                                      {[item.title ? item.id : null, item.updatedAt ?? null]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </span>
                                  )}
                                </span>
                              </label>
                            )
                          })}
                        </div>
                        <div>
                          <button
                            type="button"
                            className="draftahead-btn draftahead-btn-primary"
                            data-draftahead-history-save="true"
                            disabled={busy}
                            onClick={() => void handleSaveHistoryAllowlist()}
                          >
                            {t('privacy.history.save')}
                          </button>
                        </div>
                      </>
                    )}
                  </div>

                  <div className="draftahead-divider" />

                  <div className="draftahead-row-meta">
                    <span className="draftahead-row-label">{t('privacy.storage.title')}</span>
                    <span className="draftahead-row-desc">{t('privacy.storage.desc')}</span>
                  </div>
                  <div>
                    <button
                      type="button"
                      className="draftahead-btn draftahead-btn-danger"
                      data-draftahead-privacy-clear-all="true"
                      disabled={busy}
                      onClick={() => setConfirmClear('privacy_all')}
                    >
                      {t('memory.clear.all')}
                    </button>
                  </div>
                  {confirmClear === 'privacy_all' && (
                    <div className="draftahead-confirm-box" role="alert">
                      <span>{t('memory.clear.allConfirm')}</span>
                      <div className="draftahead-row-wrap">
                        <button
                          type="button"
                          className="draftahead-btn draftahead-btn-sm draftahead-btn-danger"
                          data-draftahead-confirm-clear="privacy_all"
                          disabled={busy}
                          onClick={() => void handleClearAllMemory()}
                        >
                          {t('memory.clear.confirmBtn')}
                        </button>
                        <button
                          type="button"
                          className="draftahead-btn draftahead-btn-sm"
                          onClick={() => setConfirmClear(null)}
                        >
                          {t('memory.clear.cancelBtn')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </details>
            </section>

            {/* Section 7: About */}
            <section className="draftahead-card" data-draftahead-section="about">
              <h3 className="draftahead-card-title">{t('section.about')}</h3>

              <div className="draftahead-row">
                <div className="draftahead-row-meta">
                  <span className="draftahead-row-label">{t('about.product')}</span>
                  <span className="draftahead-row-desc">
                    {`${t('about.versionLabel')}: ${DRAFTAHEAD_VERSION} · ${t(
                      'about.licenseLabel',
                    )}: ${DRAFTAHEAD_LICENSE}`}
                  </span>
                </div>
                <span className="draftahead-badge">{DRAFTAHEAD_LICENSE}</span>
              </div>

              <div className="draftahead-divider" />

              <div className="draftahead-row-meta">
                <span className="draftahead-row-label">{t('about.commitments.title')}</span>
                <p className="draftahead-card-desc">{t('about.commitments.body')}</p>
              </div>

              <details className="draftahead-details">
                <summary className="draftahead-details-summary">{t('about.advanced.summary')}</summary>
                <div className="draftahead-details-body">
                  <p className="draftahead-card-desc">{t('about.advanced.body')}</p>
                </div>
              </details>
            </section>
          </>
        )}
      </div>
    )
  }
}
