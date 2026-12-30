// Phases 1–4 conversation.input.overlay component:
// Mode A empty-box next-message mirror, Mode B multi-line draft text-indent mirror + Safe Hide,
// Lexical root replacement observer, 5-layer IME & trigger-menu yield, first-paint /feedback('shown'),
// and non-blocking route / budget_paused status notice bar with window-focus recovery.
import React from './react.ts'
import type { DraftAheadClientApi } from './api.ts'
import type {
  LocaleTranslate,
  ObservableSnapshot,
  OverlayStandardProps,
  TriggerMenuState,
} from './dsh.ts'
import {
  isCaretCollapsedAtEditorEnd,
  measureDraftGhostGeometry,
  measureEmptyGhostGeometry,
  type GhostGeometry,
} from './geometry.ts'
import { createFallbackTranslator } from './i18n.ts'
import {
  detectPlatform,
  evaluateOverlayKeydown,
  type ImeTrackerState,
} from './keymap.ts'
import { NextMessageOverlayController } from './overlay-controller.ts'
import type { DraftAheadClientStore } from './store.ts'

export type OverlayInjectedProps = OverlayStandardProps & {
  readonly triggerMenu: ObservableSnapshot<TriggerMenuState> | null
}

const EMPTY_OCCURRENCES: readonly unknown[] = []

function isTriggerMenuOpenOrUnknown(
  menu: ObservableSnapshot<TriggerMenuState> | null,
): boolean {
  if (!menu) return true
  try {
    const snap = menu.getSnapshot()
    if (snap?.open !== false) return true
    if (snap.hit !== null && snap.hit !== undefined) return true
    if (Array.isArray(snap.groups) && snap.groups.some(g => g?.status === 'pending')) return true
    return false
  } catch {
    return true
  }
}

function isElementFocused(el: HTMLElement | null): boolean {
  if (!el || !el.isConnected) return false
  if (el.ownerDocument.hidden || !el.ownerDocument.hasFocus()) return false
  const active = el.ownerDocument?.activeElement
  return active === el || (active !== null && el.contains(active))
}

function isSelectionCollapsedInside(el: HTMLElement | null): boolean {
  if (!el || !el.isConnected) return false
  const sel = el.ownerDocument?.defaultView?.getSelection()
  if (!sel || !sel.isCollapsed || !sel.anchorNode) return false
  return sel.anchorNode === el || el.contains(sel.anchorNode)
}

function isSelectionAtEndOfEditor(el: HTMLElement | null): boolean {
  if (!el || !el.isConnected) return false
  const sel = el.ownerDocument?.defaultView?.getSelection() ?? null
  return isCaretCollapsedAtEditorEnd(el, sel)
}

function isEditorActuallyEditable(el: HTMLElement | null): boolean {
  if (!el || !el.isConnected) return false
  if (el.getAttribute('aria-disabled') === 'true') return false
  if (el.clientWidth === 0 || el.clientHeight === 0) return false
  return el.isContentEditable || el.getAttribute('contenteditable') === 'true'
}

function measureGhostForState(
  draft: string,
  overlayEl: HTMLElement | null,
  editorEl: HTMLElement | null,
  scrollEl: HTMLElement | null,
): GhostGeometry | null {
  return draft === ''
    ? measureEmptyGhostGeometry(overlayEl, editorEl, scrollEl)
    : measureDraftGhostGeometry(overlayEl, editorEl, scrollEl)
}

export function createOverlayView(
  api: DraftAheadClientApi,
  store: DraftAheadClientStore,
  fallbackTranslator?: LocaleTranslate,
) {
  return function DraftAheadOverlayView(props: OverlayInjectedProps) {
    const { sessionId, useSession, useInput, inputActions, triggerMenu } = props
    const t = props.t ?? fallbackTranslator ?? createFallbackTranslator()

    const running = useSession(s => Boolean(s?.running))
    const draft = useInput(i => i?.draft ?? '')
    const draftRev = useInput(i => i?.draftRev ?? 0)
    const phase = useInput(i => i?.phase ?? 'plain')
    const hasClaim = useInput(i => i?.claim != null)
    const occurrences = useInput(i => i?.occurrences ?? EMPTY_OCCURRENCES)
    const occurrencesCount = occurrences.length

    const overlayRef = React.useRef<HTMLDivElement | null>(null)
    const paintedRef = React.useRef<string | null>(null)
    const cardRef = React.useRef<HTMLElement | null>(null)
    const editorRef = React.useRef<HTMLElement | null>(null)
    const scrollRef = React.useRef<HTMLElement | null>(null)
    const imeRef = React.useRef<ImeTrackerState>({ composing: false, lastCompositionEndAt: 0 })
    const platformRef = React.useRef(detectPlatform())

    const latestPropsRef = React.useRef({
      sessionId,
      running,
      draft,
      draftRev,
      phase,
      hasClaim,
      occurrencesCount,
      inputActions,
      triggerMenu,
    })
    latestPropsRef.current = {
      sessionId,
      running,
      draft,
      draftRev,
      phase,
      hasClaim,
      occurrencesCount,
      inputActions,
      triggerMenu,
    }

    const controllerRef = React.useRef<NextMessageOverlayController | null>(null)
    if (!controllerRef.current) {
      controllerRef.current = new NextMessageOverlayController(api, store, () => {
        const cur = latestPropsRef.current
        const editor = editorRef.current
        const card = cardRef.current
        const menuOpen =
          isTriggerMenuOpenOrUnknown(cur.triggerMenu) ||
          Boolean(card?.isConnected && card.querySelector('[data-trigger-menu]') !== null)
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
        const imeActive =
          imeRef.current.composing ||
          Boolean(editor?.hasAttribute('data-composer-composing')) ||
          (imeRef.current.lastCompositionEndAt > 0 && now - imeRef.current.lastCompositionEndAt < 50)

        return {
          sessionId: cur.sessionId,
          running: cur.running,
          draft: cur.draft,
          draftRev: cur.draftRev,
          phase: cur.phase,
          hasClaim: cur.hasClaim,
          occurrencesCount: cur.occurrencesCount,
          locale: 'zh-CN',
          isEditorEditable: () => isEditorActuallyEditable(editor),
          isEditorFocused: () => isElementFocused(editor),
          isSelectionCollapsedInEditor: () => isSelectionCollapsedInside(editor),
          isSelectionAtEditorEnd: () => isSelectionAtEndOfEditor(editor),
          isSameEditor: captured => captured !== null && editor !== null && captured === editor && editor.isConnected,
          getEditorIdentity: () => (editor && editor.isConnected ? editor : null),
          isImeActive: () => imeActive,
          isMenuOpenOrUnknown: () => menuOpen,
          inputActions: cur.inputActions,
        }
      })
    }
    const controller = controllerRef.current

    const [storeSnap, setStoreSnap] = React.useState(() => store.getSnapshot())
    const [ctrlSnap, setCtrlSnap] = React.useState(() => controller.getSnapshot())
    const [geometry, setGeometry] = React.useState<GhostGeometry | null>(null)
    const [menuActive, setMenuActive] = React.useState(() => isTriggerMenuOpenOrUnknown(triggerMenu))

    // Subscribe to store & controller snapshots + cross-view settings invalidation.
    React.useEffect(() => {
      const unsubStore = store.subscribe(() => {
        const next = store.getSnapshot()
        setStoreSnap(next)
        controller.syncRunningAnchorIfNeeded()
      })
      const unsubInv = store.onInvalidate(() => {
        controller.handlePolicyInvalidation()
      })
      const unsubCtrl = controller.subscribe(() => {
        setCtrlSnap(controller.getSnapshot())
      })
      if (!store.getSnapshot().settings && !store.getSnapshot().loading) {
        void store.refreshSettings()
      }
      return () => {
        unsubStore()
        unsubInv()
        unsubCtrl()
      }
    }, [controller])

    // Dispose controller cleanly on component unmount.
    React.useEffect(() => {
      return () => {
        controller.dispose()
      }
    }, [controller])

    // Register active overlay sessionId for settings page; clear on unmount or session switch.
    const prevSessionIdRef = React.useRef(sessionId)
    React.useLayoutEffect(() => {
      if (prevSessionIdRef.current !== sessionId) {
        prevSessionIdRef.current = sessionId
        controller.handleSessionChanged()
      }
      return store.registerOverlay(controller.viewId, sessionId)
    }, [controller, sessionId])

    // Subscribe to native / and @ trigger menu state.
    React.useEffect(() => {
      const syncMenu = () => {
        const active = isTriggerMenuOpenOrUnknown(triggerMenu)
        setMenuActive(active)
        if (active) {
          controller.invalidate('Idle', false)
        }
      }
      syncMenu()
      if (!triggerMenu) return
      return triggerMenu.subscribe(syncMenu)
    }, [controller, triggerMenu])

    // Observe running edge (true -> false) in this view.
    React.useEffect(() => {
      controller.handleRunningChange(running)
    }, [controller, running, sessionId])

    // Process draft / draftRev / phase / claim / occurrences synchronously before paint
    // so partial acceptance pendingSelfInsert rebinds on the same frame without flicker.
    React.useLayoutEffect(() => {
      controller.handleDraftOrPhaseChange()
    }, [controller, sessionId, draft, draftRev, phase, hasClaim, occurrencesCount])

    // Card-scoped DOM discovery, Lexical root replacement MutationObserver,
    // capture-phase keydown, IME/blur/input/selectionchange/window-focus listeners, and rAF geometry sync.
    const configEnabled = Boolean(storeSnap.settings?.config.line.enabled && storeSnap.settings.config.privacy.permissions.sessionContext)

    React.useEffect(() => {
      if (!configEnabled) {
        editorRef.current = null
        scrollRef.current = null
        setGeometry(null)
        return
      }
      const overlayEl = overlayRef.current
      if (!overlayEl) return
      const cardEl = overlayEl.closest('[data-composer-card]') as HTMLElement | null
      cardRef.current = cardEl
      if (!cardEl) return

      let boundEditor: HTMLElement | null = null
      let boundScroll: HTMLElement | null = null
      let resizeObserver: ResizeObserver | null = null
      let rafId = 0
      let pendingExpireRaf = 0
      let disposed = false

      const scheduleMeasure = () => {
        if (disposed || rafId) return
        rafId = requestAnimationFrame(() => {
          rafId = 0
          const activePreview = controller.getActivePreview()
          const cur = latestPropsRef.current
          if (!activePreview || cur.occurrencesCount > 0) {
            setGeometry(null)
            return
          }
          setGeometry(measureGhostForState(cur.draft, overlayRef.current, boundEditor, boundScroll))
        })
      }

      const schedulePendingSelfInsertExpiry = () => {
        if (pendingExpireRaf) cancelAnimationFrame(pendingExpireRaf)
        pendingExpireRaf = requestAnimationFrame(() => {
          pendingExpireRaf = 0
          controller.expirePendingSelfInsert()
        })
      }

      const onKeyDownCapture = (event: KeyboardEvent) => {
        const cur = latestPropsRef.current
        const settings = store.getSnapshot().settings
        const cfg = settings?.config
        const enabled = Boolean(cfg?.line.enabled && cfg.privacy.permissions.sessionContext)
        const activePreview = controller.getActivePreview()
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
        const decision = evaluateOverlayKeydown({
          enabled,
          phase: cur.phase,
          hasClaim: cur.hasClaim,
          isFocused: isElementFocused(boundEditor) && isEditorActuallyEditable(boundEditor),
          sessionRunning: cur.running,
          draft: cur.draft,
          hasPreview: activePreview !== null && paintedRef.current === activePreview.guard.requestId &&
            !controller.hasPendingSelfInsert() && cur.occurrencesCount === 0,
          candidateCount: activePreview?.preview.candidates.length ?? 0,
          menuOpenOrUnknown: isTriggerMenuOpenOrUnknown(cur.triggerMenu),
          hasTriggerMenuDom: cardEl.querySelector('[data-trigger-menu]') !== null,
          imeState: imeRef.current,
          editorEl: boundEditor,
          platform: platformRef.current,
          shortcuts: cfg?.local.shortcuts[platformRef.current],
          allowManualEmpty: Boolean(cfg?.line.nextMessage),
          allowManualDraft: Boolean(
            cfg?.line.draftContinuation && cfg.privacy.permissions.draft && cur.occurrencesCount === 0,
          ),
          now,
          event,
        })

        if (decision.kind === 'yield') {
          if (!cur.running && event.key === 'Escape') {
            controller.dismissStatusNotice()
          }
          return
        }

        if (decision.action !== 'manual' && !controller.canUsePreview()) return
        event.preventDefault()
        event.stopPropagation()

        if (decision.action === 'accept') {
          if (controller.acceptFull() && controller.hasPendingSelfInsert()) {
            schedulePendingSelfInsertExpiry()
          }
        } else if (decision.action === 'partial') {
          if (controller.acceptPartial() && controller.hasPendingSelfInsert()) {
            schedulePendingSelfInsertExpiry()
          }
        } else if (decision.action === 'dismiss') {
          controller.dismissPreview()
        } else if (decision.action === 'next') {
          controller.cycleCandidate(1)
        } else if (decision.action === 'previous') {
          controller.cycleCandidate(-1)
        } else if (decision.action === 'manual') {
          void controller.triggerManual()
        }
      }

      const onCompositionStart = () => {
        imeRef.current.composing = true
        controller.handleCompositionStart()
      }

      const onCompositionEnd = () => {
        imeRef.current.composing = false
        imeRef.current.lastCompositionEndAt =
          typeof performance !== 'undefined' ? performance.now() : Date.now()
        controller.handleCompositionEnd()
      }

      const onBeforeInput = () => {
        controller.handleUserTyping()
      }

      const onBlur = () => {
        controller.handleBlur()
      }

      const onFocus = () => {
        store.markOverlayActive(controller.viewId, latestPropsRef.current.sessionId)
        controller.handleWindowFocusOrVisibility()
        scheduleMeasure()
      }

      const onWindowFocus = () => {
        void store.refreshSettings()
        controller.handleWindowFocusOrVisibility()
      }

      const onVisibilityChange = () => {
        if (document.visibilityState === 'visible') {
          onWindowFocus()
        } else {
          controller.handleBlur()
        }
      }

      const onScroll = () => {
        scheduleMeasure()
      }

      const onSelectionChange = () => {
        controller.handleSelectionChange()
      }

      const unbindNodes = () => {
        if (boundEditor) {
          boundEditor.removeEventListener('keydown', onKeyDownCapture, true)
          boundEditor.removeEventListener('compositionstart', onCompositionStart)
          boundEditor.removeEventListener('compositionend', onCompositionEnd)
          boundEditor.removeEventListener('beforeinput', onBeforeInput)
          boundEditor.removeEventListener('blur', onBlur)
          boundEditor.removeEventListener('focus', onFocus)
        }
        if (boundScroll) {
          boundScroll.removeEventListener('scroll', onScroll)
        }
        if (resizeObserver) {
          resizeObserver.disconnect()
          resizeObserver = null
        }
        boundEditor = null
        boundScroll = null
        editorRef.current = null
        scrollRef.current = null
      }

      const syncNodes = () => {
        const nextEditor = cardEl.querySelector('[data-composer-input]') as HTMLElement | null
        const nextScroll = cardEl.querySelector('[data-input-scroll]') as HTMLElement | null
        const editorChanged = nextEditor !== boundEditor || (boundEditor !== null && !boundEditor.isConnected)
        const scrollChanged = nextScroll !== boundScroll || (boundScroll !== null && !boundScroll.isConnected)

        if (!editorChanged && !scrollChanged) return

        const hadEditor = boundEditor !== null
        unbindNodes()

        if (hadEditor && editorChanged) {
          imeRef.current.composing = false
          imeRef.current.lastCompositionEndAt = 0
          controller.handleEditorReplaced()
        }

        if (!configEnabled) {
          setGeometry(null)
          return
        }

        boundEditor = nextEditor
        boundScroll = nextScroll
        editorRef.current = nextEditor
        scrollRef.current = nextScroll

        if (boundEditor) {
          boundEditor.addEventListener('keydown', onKeyDownCapture, true)
          boundEditor.addEventListener('compositionstart', onCompositionStart)
          boundEditor.addEventListener('compositionend', onCompositionEnd)
          boundEditor.addEventListener('beforeinput', onBeforeInput)
          boundEditor.addEventListener('blur', onBlur)
          boundEditor.addEventListener('focus', onFocus)
        }
        if (boundScroll) {
          boundScroll.addEventListener('scroll', onScroll, { passive: true })
        }
        if (typeof ResizeObserver !== 'undefined' && (boundEditor || boundScroll)) {
          resizeObserver = new ResizeObserver(() => scheduleMeasure())
          if (boundEditor) resizeObserver.observe(boundEditor)
          if (boundScroll) resizeObserver.observe(boundScroll)
        }
        scheduleMeasure()
      }

      syncNodes()

      const cardObserver = new MutationObserver(() => {
        syncNodes()
        if (cardEl.querySelector('[data-trigger-menu]') !== null) {
          controller.invalidate('Idle', false)
        }
      })
      cardObserver.observe(cardEl, { childList: true, subtree: true })

      const themeObserver = new MutationObserver(() => scheduleMeasure())
      if (document.body) {
        themeObserver.observe(document.body, {
          attributes: true,
          attributeFilter: ['data-ds-dark-theme', 'style', 'class'],
        })
      }
      if (document.documentElement) {
        themeObserver.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['style', 'class'],
        })
      }

      const vv = window.visualViewport
      const onViewportResize = () => scheduleMeasure()
      vv?.addEventListener('resize', onViewportResize)
      document.addEventListener('selectionchange', onSelectionChange)
      window.addEventListener('focus', onWindowFocus)
      window.addEventListener('blur', onBlur)
      document.addEventListener('visibilitychange', onVisibilityChange)

      void document.fonts?.ready?.then(scheduleMeasure, () => {})

      return () => {
        disposed = true
        if (rafId) cancelAnimationFrame(rafId)
        if (pendingExpireRaf) cancelAnimationFrame(pendingExpireRaf)
        cardObserver.disconnect()
        themeObserver.disconnect()
        vv?.removeEventListener('resize', onViewportResize)
        document.removeEventListener('selectionchange', onSelectionChange)
        window.removeEventListener('focus', onWindowFocus)
        window.removeEventListener('blur', onBlur)
        document.removeEventListener('visibilitychange', onVisibilityChange)
        unbindNodes()
        cardRef.current = null
        imeRef.current = { composing: false, lastCompositionEndAt: 0 }
      }
    }, [controller, configEnabled, sessionId])

    // Compute visible preview state.
    const activeGuard =
      ctrlSnap.prediction.state === 'Streaming' || ctrlSnap.prediction.state === 'Ready'
        ? ctrlSnap.prediction.guard
        : null
    const activePreview =
      ctrlSnap.prediction.state === 'Streaming' || ctrlSnap.prediction.state === 'Ready'
        ? ctrlSnap.prediction.preview
        : null
    const selectedCandidate = activePreview
      ? activePreview.candidates.find(c => c.index === activePreview.selectedIndex) ?? null
      : null
    const remainingText =
      activePreview && selectedCandidate ? selectedCandidate.text.slice(activePreview.consumed) : ''
    const canShowGhost =
      configEnabled &&
      activeGuard?.sessionId === sessionId &&
      activeGuard.policyRev === storeSnap.settings?.policyRev &&
      activeGuard.draftRev === draftRev &&
      activeGuard.draftSnapshot === draft &&
      phase === 'plain' &&
      !hasClaim &&
      occurrencesCount === 0 &&
      !running &&
      !menuActive &&
      remainingText.length > 0

    // Measure synchronously before paint so Mode B partial rebind renders on the same frame with zero flicker.
    React.useLayoutEffect(() => {
      if (!canShowGhost) {
        setGeometry(null)
        return
      }
      const nextGeom = measureGhostForState(draft, overlayRef.current, editorRef.current, scrollRef.current)
      setGeometry(nextGeom)
    }, [canShowGhost, draft, draftRev, remainingText, activePreview?.candidates.length])

    // Report /feedback('shown') strictly once per requestId only when the ghost actually paints (not Safe-Hidden).
    const isGhostPainted = Boolean(canShowGhost && activeGuard && activePreview && selectedCandidate && geometry)
    const paintedRequestId = isGhostPainted && activeGuard ? activeGuard.requestId : null
    const paintedIndex = isGhostPainted && selectedCandidate ? selectedCandidate.index : null

    React.useLayoutEffect(() => {
      paintedRef.current = paintedRequestId
      if (paintedRequestId !== null && paintedIndex !== null) {
        controller.markPreviewShown(paintedRequestId, paintedIndex)
      }
    }, [controller, paintedRequestId])

    const notice = ctrlSnap.statusNotice
    const selectedPos =
      activePreview && selectedCandidate
        ? activePreview.candidates.findIndex(c => c.index === selectedCandidate.index) + 1
        : 0

    return (
      <div ref={overlayRef} className="draftahead-overlay-root" data-draftahead-overlay="true">
        {isGhostPainted && activePreview && selectedCandidate && geometry && (
          <div
            className="draftahead-ghost-clip"
            aria-hidden="true"
            style={{
              top: `${geometry.clipTop}px`,
              left: `${geometry.clipLeft}px`,
              width: `${geometry.clipWidth}px`,
              height: `${geometry.clipHeight}px`,
            }}
          >
            <div
              className="draftahead-ghost-text"
              data-draftahead-empty-ghost={geometry.mode === 'empty' ? 'true' : undefined}
              data-draftahead-draft-ghost={geometry.mode === 'draft' ? 'true' : undefined}
              aria-hidden="true"
              style={{
                top: `${geometry.textTop}px`,
                left: `${geometry.textLeft}px`,
                width: `${geometry.textWidth}px`,
                maxHeight: `${geometry.textMaxHeight}px`,
                overflow: 'hidden',
                textIndent: geometry.mode === 'draft' ? `${geometry.textIndent}px` : undefined,
                fontFamily: geometry.fontFamily,
                fontSize: geometry.fontSize,
                fontWeight: geometry.fontWeight,
                lineHeight: geometry.lineHeight,
                letterSpacing: geometry.letterSpacing,
                wordSpacing: geometry.wordSpacing,
                tabSize: geometry.tabSize,
                direction: geometry.direction,
                textAlign: geometry.textAlign as React.CSSProperties['textAlign'],
              }}
            >
              {remainingText}
            </div>
          </div>
        )}

        {isGhostPainted && geometry && activePreview && activePreview.candidates.length > 1 && (
          <div className="draftahead-multi-badge" aria-hidden="true">
            {t('overlay.hint.multi', {
              current: selectedPos || 1,
              total: activePreview.candidates.length,
            })}
          </div>
        )}

        {notice && (
          <div className="draftahead-status-bar" role="status" aria-live="polite" data-draftahead-status={notice.code}>
            <span>
              {notice.code === 'budget_paused'
                ? t('overlay.notice.budget_paused')
                : t(`overlay.notice.${notice.code}`, {
                    provider: notice.route.provider,
                    model: notice.route.model,
                  })}
            </span>
            <button
              type="button"
              className="draftahead-status-dismiss"
              onMouseDown={e => e.preventDefault()}
              onClick={() => controller.dismissStatusNotice()}
            >
              {t('overlay.notice.dismiss')}
            </button>
          </div>
        )}
      </div>
    )
  }
}
