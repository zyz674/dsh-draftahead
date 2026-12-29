// Phase 1 minimal settings.section ('nextcue') for transparent consent, enablement,
// provider authorization, and same-provider non-reasoning fallback mapping.
import React from './react.ts'
import type { ModelChoice, NextCueConfig } from '../shared/contracts.ts'
import type { NextCueClientApi } from './api.ts'
import type { LocaleTranslate, SettingsSectionStandardProps } from './dsh.ts'
import { createFallbackTranslator } from './i18n.ts'
import type { NextCueClientStore } from './store.ts'

type BannerState =
  | { readonly kind: 'info'; readonly text: string }
  | { readonly kind: 'error'; readonly text: string }
  | null

function uniqueProviders(choices: readonly ModelChoice[], current: ModelChoice | null): string[] {
  const seen = new Set<string>()
  if (current) seen.add(current.provider)
  for (const choice of choices) seen.add(choice.provider)
  return [...seen]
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

export function createSettingsView(
  api: NextCueClientApi,
  store: NextCueClientStore,
  fallbackTranslator?: LocaleTranslate,
) {
  return function NextCueSettingsView(props: SettingsSectionStandardProps) {
    const t = props.t ?? fallbackTranslator ?? createFallbackTranslator()

    const [storeSnap, setStoreSnap] = React.useState(() => store.getSnapshot())
    const [modelsState, setModelsState] = React.useState<{
      loading: boolean
      current: ModelChoice | null
      choices: ModelChoice[]
      error: boolean
    }>({ loading: true, current: null, choices: [], error: false })
    const [busy, setBusy] = React.useState(false)
    const [banner, setBanner] = React.useState<BannerState>(null)
    const [selectedFallback, setSelectedFallback] = React.useState('')

    React.useEffect(() => {
      return store.subscribe(() => {
        setStoreSnap(store.getSnapshot())
      })
    }, [])

    const loadAll = React.useCallback(async () => {
      const sid = store.getSnapshot().lastActiveSessionId ?? undefined
      setModelsState(prev => ({ ...prev, loading: true, error: false }))
      const [, modelsRes] = await Promise.all([
        store.refreshSettings(true),
        api.fetchModels(sid),
      ])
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
    }, [])

    React.useEffect(() => {
      void loadAll()
    }, [loadAll, storeSnap.lastActiveSessionId])

    const settings = storeSnap.settings
    const config = settings?.config
    const canEditLine = settings?.canEditLine ?? false
    const currentModel = modelsState.current
    const fallbackCandidates = React.useMemo(
      () => eligibleFallbacksFor(currentModel, modelsState.choices),
      [currentModel, modelsState.choices],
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

    const handleOneClickEnable = async () => {
      if (!currentModel || busy) return
      setBusy(true)
      setBanner(null)
      try {
        const res = await store.enableAndAuthorizeProvider(currentModel.provider)
        if (!res.ok) {
          reportWriteFailure(res.stale, res.failure?.code)
        } else if (res.enabledLine) {
          setBanner({ kind: 'info', text: t('onboarding.done', { provider: currentModel.provider }) })
        } else {
          setBanner({
            kind: 'info',
            text: t('onboarding.done.readOnly', { provider: currentModel.provider }),
          })
        }
      } finally {
        setBusy(false)
      }
    }

    const handleToggleLine = async (field: 'enabled' | 'nextMessage', checked: boolean) => {
      if (!config || !canEditLine || busy) return
      setBusy(true)
      setBanner(null)
      try {
        const nextLine = { ...config.line, [field]: checked }
        const res = await store.writeSection('line', nextLine)
        if (!res.ok) {
          reportWriteFailure(res.stale, res.failure?.code)
        } else {
          setBanner({ kind: 'info', text: t('status.saved') })
        }
      } finally {
        setBusy(false)
      }
    }

    const handleAuthorizeProvider = async (provider: string, authorize: boolean) => {
      if (!config || busy) return
      setBusy(true)
      setBanner(null)
      try {
        const existing = config.privacy.authorizedProviders
        const nextProviders = authorize
          ? existing.includes(provider)
            ? existing
            : [...existing, provider]
          : existing.filter(p => p !== provider)
        const nextPrivacy: NextCueConfig['privacy'] = {
          ...config.privacy,
          authorizedProviders: nextProviders,
        }
        const res = await store.writeSection('privacy', nextPrivacy)
        if (!res.ok) {
          reportWriteFailure(res.stale, res.failure?.code)
        } else {
          setBanner({ kind: 'info', text: t('status.saved') })
        }
      } finally {
        setBusy(false)
      }
    }

    const handleApproveFallback = async () => {
      if (!config || !currentModel || !selectedFallback || busy) return
      setBusy(true)
      setBanner(null)
      try {
        const filtered = config.privacy.approvedFallbacks.filter(
          item => !(item.provider === currentModel.provider && item.fromModel === currentModel.model),
        )
        const nextPrivacy: NextCueConfig['privacy'] = {
          ...config.privacy,
          approvedFallbacks: [
            ...filtered,
            {
              provider: currentModel.provider,
              fromModel: currentModel.model,
              toModel: selectedFallback,
            },
          ],
        }
        const res = await store.writeSection('privacy', nextPrivacy)
        if (!res.ok) {
          reportWriteFailure(res.stale, res.failure?.code)
        } else {
          setBanner({ kind: 'info', text: t('status.saved') })
        }
      } finally {
        setBusy(false)
      }
    }

    const handleRemoveFallback = async (provider: string, fromModel: string) => {
      if (!config || busy) return
      setBusy(true)
      setBanner(null)
      try {
        const nextPrivacy: NextCueConfig['privacy'] = {
          ...config.privacy,
          approvedFallbacks: config.privacy.approvedFallbacks.filter(
            item => !(item.provider === provider && item.fromModel === fromModel),
          ),
        }
        const res = await store.writeSection('privacy', nextPrivacy)
        if (!res.ok) {
          reportWriteFailure(res.stale, res.failure?.code)
        } else {
          setBanner({ kind: 'info', text: t('status.saved') })
        }
      } finally {
        setBusy(false)
      }
    }

    const availableProviders = React.useMemo(
      () => uniqueProviders(modelsState.choices, currentModel),
      [modelsState.choices, currentModel],
    )
    const authorizedProviders = config?.privacy.authorizedProviders ?? []
    const unauthorizedProviders = availableProviders.filter(p => !authorizedProviders.includes(p))
    const currentMapping =
      config && currentModel
        ? config.privacy.approvedFallbacks.find(
            f => f.provider === currentModel.provider && f.fromModel === currentModel.model,
          ) ?? null
        : null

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
                  {currentModel ? (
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
                          ? t('onboarding.cta', { provider: currentModel.provider })
                          : t('onboarding.cta.readOnlyLine', { provider: currentModel.provider })}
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

            {/* Core Switches */}
            <section className="nextcue-card">
              <h3 className="nextcue-card-title">{t('section.switches')}</h3>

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
                  onChange={e => void handleToggleLine('enabled', e.target.checked)}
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
                  onChange={e => void handleToggleLine('nextMessage', e.target.checked)}
                />
              </label>
            </section>

            {/* Current Session Model & Provider Authorization */}
            <section className="nextcue-card">
              <h3 className="nextcue-card-title">{t('section.model')}</h3>

              <div className="nextcue-row">
                <div className="nextcue-row-meta">
                  <span className="nextcue-row-label">{t('model.current.label')}</span>
                  {currentModel ? (
                    <span className="nextcue-row-desc" data-nextcue-current-model="true">
                      {`${t('model.provider')}: ${currentModel.provider} · ${t('model.id')}: ${currentModel.label ?? currentModel.model}`}
                    </span>
                  ) : (
                    <span className="nextcue-row-desc">{t('model.current.none')}</span>
                  )}
                </div>

                {currentModel && (
                  <div className="nextcue-pill-list">
                    <span
                      className={`nextcue-badge ${
                        currentModel.reasoningOff === 'unconfirmed' ? 'nextcue-badge-warn' : 'nextcue-badge-ok'
                      }`}
                      data-nextcue-reasoning-status={currentModel.reasoningOff}
                    >
                      {t(`model.reasoning.${currentModel.reasoningOff}`)}
                    </span>
                    <span
                      className={`nextcue-badge ${
                        authorizedProviders.includes(currentModel.provider)
                          ? 'nextcue-badge-ok'
                          : 'nextcue-badge-warn'
                      }`}
                    >
                      {authorizedProviders.includes(currentModel.provider)
                        ? t('model.authorized')
                        : t('model.unauthorized')}
                    </span>
                  </div>
                )}
              </div>

              <div className="nextcue-divider" />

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
              {currentModel && currentModel.reasoningOff === 'unconfirmed' && (
                <>
                  <div className="nextcue-divider" />
                  <div className="nextcue-row-meta" data-nextcue-fallback-panel="true">
                    <span className="nextcue-row-label">{t('fallback.title')}</span>
                    <span className="nextcue-row-desc">
                      {t('fallback.desc', {
                        provider: currentModel.provider,
                        model: currentModel.model,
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
                        {t('fallback.noneAvailable', { provider: currentModel.provider })}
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
          </>
        )}
      </div>
    )
  }
}
