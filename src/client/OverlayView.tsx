// Phase 1 conversation.input.overlay component: empty-box next-message ghost mirror,
// Lexical root replacement observer, 5-layer IME & trigger-menu yield, and route notice bar.
import React from './react.ts'
import type { NextCueClientApi } from './api.ts'
import type {
  LocaleTranslate,
  ObservableSnapshot,
  OverlayStandardProps,
  TriggerMenuState,
} from './dsh.ts'
import { createFallbackTranslator } from './i18n.ts'
import {
  detectPlatform,
  evaluateOverlayKeydown,
  type ImeTrackerState,
} from './keymap.ts'
import { NextMessageOverlayController } from './overlay-controller.ts'
import type { NextCueClientStore } from './store.ts'

export type OverlayInjectedProps = OverlayStandardProps & {
  readonly triggerMenu: ObservableSnapshot<TriggerMenuState> | null
}

type GhostGeometry = {
  readonly clipTop: number
  readonly clipLeft: number
  readonly clipWidth: number
  readonly clipHeight: number
  readonly textTop: number
  readonly textLeft: number
  readonly textWidth: number
  readonly fontFamily: string
  readonly fontSize: string
  readonly fontWeight: string
  readonly lineHeight: string
  readonly letterSpacing: string
  readonly wordSpacing: string
  readonly tabSize: string
  readonly direction: 'ltr' | 'rtl'
  readonly textAlign: string
}

function isTriggerMenuOpenOrUnknown(
  menu: ObservableSnapshot<TriggerMenuState> | null,
): boolean {
  if (!menu) return true
  try {
    const snap = menu.getSnapshot()
    if (!snap) return true
    if (snap.open) return true
    if (snap.hit !== null && snap.hit !== undefined) return true
    if (Array.isArray(snap.groups) && snap.groups.some(g => g?.status === 'pending')) return true
    return false
  } catch {
    return true
  }
}

function isElementFocused(el: HTMLElement | null): boolean {
  if (!el || !el.isConnected) return false
  const active = el.ownerDocument?.activeElement
  return active === el || (active !== null && el.contains(active))
}

function isSelectionCollapsedInside(el: HTMLElement | null): boolean {
  if (!el || !el.isConnected) return false
  const sel = el.ownerDocument?.defaultView?.getSelection()
  if (!sel || !sel.isCollapsed || !sel.anchorNode) return false
  return sel.anchorNode === el || el.contains(sel.anchorNode)
}

function isEditorActuallyEditable(el: HTMLElement | null): boolean {
  if (!el || !el.isConnected) return false
  if (el.getAttribute('aria-disabled') === 'true') return false
  if (el.clientWidth === 0 || el.clientHeight === 0) return false
  return el.isContentEditable || el.getAttribute('contenteditable') === 'true'
}

function parsePx(value: string): number {
  const n = Number.parseFloat(value)
  return Number.isFinite(n) ? n : 0
}

function measureEmptyGhostGeometry(
  overlayEl: HTMLElement | null,
  editorEl: HTMLElement | null,
  scrollEl: HTMLElement | null,
): GhostGeometry | null {
  if (!overlayEl || !editorEl || !scrollEl) return null
  if (!overlayEl.isConnected || !editorEl.isConnected || !scrollEl.isConnected) return null
  if (editorEl.clientWidth <= 0 || editorEl.clientHeight <= 0 || scrollEl.clientWidth <= 0 || scrollEl.clientHeight <= 0) {
    return null
  }

  const overlayRect = overlayEl.getBoundingClientRect()
  const scrollRect = scrollEl.getBoundingClientRect()
  const editorRect = editorEl.getBoundingClientRect()

  if (scrollRect.width <= 0 || scrollRect.height <= 0 || editorRect.width <= 0 || editorRect.height <= 0) {
    return null
  }

  const win = overlayEl.ownerDocument?.defaultView
  if (!win) return null

  const editorStyle = win.getComputedStyle(editorEl)
  const padTop = parsePx(editorStyle.paddingTop)
  const padLeft = parsePx(editorStyle.paddingLeft)
  const padRight = parsePx(editorStyle.paddingRight)

  // Prefer the first paragraph block inside Lexical's empty contentEditable; fall back to editor content box origin.
  const firstBlock = editorEl.querySelector('p, div') as HTMLElement | null
  const firstRect = firstBlock && firstBlock.isConnected ? firstBlock.getBoundingClientRect() : null
  const useBlock = firstRect !== null && firstRect.width > 0 && firstRect.height > 0
  const originTop = useBlock ? firstRect.top : editorRect.top + padTop
  const originLeft = useBlock ? firstRect.left : editorRect.left + padLeft
  const typoStyle = useBlock && firstBlock ? win.getComputedStyle(firstBlock) : editorStyle

  const textWidth = Math.max(0, editorEl.clientWidth - padLeft - padRight)
  if (textWidth <= 0) return null

  return {
    clipTop: scrollRect.top - overlayRect.top,
    clipLeft: scrollRect.left - overlayRect.left,
    clipWidth: scrollRect.width,
    clipHeight: scrollRect.height,
    textTop: originTop - scrollRect.top,
    textLeft: originLeft - scrollRect.left,
    textWidth,
    fontFamily: typoStyle.fontFamily || editorStyle.fontFamily,
    fontSize: typoStyle.fontSize || editorStyle.fontSize,
    fontWeight: typoStyle.fontWeight || editorStyle.fontWeight,
    lineHeight: typoStyle.lineHeight || editorStyle.lineHeight,
    letterSpacing: typoStyle.letterSpacing || editorStyle.letterSpacing,
    wordSpacing: typoStyle.wordSpacing || editorStyle.wordSpacing,
    tabSize: typoStyle.tabSize || editorStyle.tabSize || '4',
    direction: (typoStyle.direction === 'rtl' ? 'rtl' : 'ltr'),
    textAlign: typoStyle.textAlign || editorStyle.textAlign || 'start',
  }
}

export function createOverlayView(
  api: NextCueClientApi,
  store: NextCueClientStore,
  fallbackTranslator?: LocaleTranslate,
) {
  return function NextCueOverlayView(props: OverlayInjectedProps) {
    const { sessionId, useSession, useInput, inputActions, triggerMenu } = props
    const t = props.t ?? fallbackTranslator ?? createFallbackTranslator()

    const running = useSession(s => Boolean(s?.running))
    const draft = useInput(i => i?.draft ?? '')
    const draftRev = useInput(i => i?.draftRev ?? 0)
    const phase = useInput(i => i?.phase ?? 'plain')
    const hasClaim = useInput(i => i?.claim != null)

    const overlayRef = React.useRef<HTMLDivElement | null>(null)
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
          isEditorEditable: () => isEditorActuallyEditable(editor),
          isEditorFocused: () => isElementFocused(editor),
          isSelectionCollapsedInEditor: () => isSelectionCollapsedInside(editor),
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
    React.useEffect(() => {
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
    }, [controller, running])

    // Invalidate immediately on draft, draftRev, phase, or claim changes.
    React.useEffect(() => {
      controller.handleDraftOrPhaseChange()
    }, [controller, draft, draftRev, phase, hasClaim])

    // Card-scoped DOM discovery, Lexical root replacement MutationObserver,
    // capture-phase keydown, IME/blur/input/selectionchange listeners, and rAF geometry sync.
    const configEnabled = Boolean(storeSnap.settings?.config.line.enabled)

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

      const scheduleMeasure = () => {
        if (rafId) return
        rafId = requestAnimationFrame(() => {
          rafId = 0
          const activePreview = controller.getActivePreview()
          if (!activePreview || latestPropsRef.current.draft !== '') {
            setGeometry(null)
            return
          }
          setGeometry(measureEmptyGhostGeometry(overlayRef.current, boundEditor, boundScroll))
        })
      }

      const onKeyDownCapture = (event: KeyboardEvent) => {
        const cur = latestPropsRef.current
        const settings = store.getSnapshot().settings
        const enabled = Boolean(settings?.config.line.enabled && settings.config.line.nextMessage)
        const activePreview = controller.getActivePreview()
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
        const decision = evaluateOverlayKeydown({
          enabled,
          phase: cur.phase,
          hasClaim: cur.hasClaim,
          isFocused: isElementFocused(boundEditor),
          sessionRunning: cur.running,
          draft: cur.draft,
          hasPreview: activePreview !== null,
          candidateCount: activePreview?.preview.candidates.length ?? 0,
          menuOpenOrUnknown: isTriggerMenuOpenOrUnknown(cur.triggerMenu),
          hasTriggerMenuDom: cardEl.querySelector('[data-trigger-menu]') !== null,
          imeState: imeRef.current,
          editorEl: boundEditor,
          platform: platformRef.current,
          shortcuts: settings?.config.local.shortcuts[platformRef.current],
          now,
          event,
        })

        if (decision.kind === 'yield') {
          // Pressing Escape while status notice is visible (and session is not running) clears notice without blocking Escape.
          if (!cur.running && event.key === 'Escape') {
            controller.dismissStatusNotice()
          }
          return
        }

        event.preventDefault()
        event.stopPropagation()

        if (decision.action === 'accept') {
          controller.acceptFull()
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
        controller.invalidate('Idle', false)
      }

      const onCompositionEnd = () => {
        imeRef.current.composing = false
        imeRef.current.lastCompositionEndAt =
          typeof performance !== 'undefined' ? performance.now() : Date.now()
      }

      const onBeforeInput = () => {
        controller.invalidate('Idle', true)
      }

      const onBlur = () => {
        controller.handleBlur()
      }

      const onFocus = () => {
        store.markOverlayActive(controller.viewId, latestPropsRef.current.sessionId)
        scheduleMeasure()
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

      let fontsCanceled = false
      void document.fonts?.ready?.then(() => {
        if (!fontsCanceled) scheduleMeasure()
      })

      return () => {
        fontsCanceled = true
        if (rafId) cancelAnimationFrame(rafId)
        cardObserver.disconnect()
        themeObserver.disconnect()
        vv?.removeEventListener('resize', onViewportResize)
        document.removeEventListener('selectionchange', onSelectionChange)
        unbindNodes()
      }
    }, [controller, configEnabled, sessionId])

    // Re-measure whenever active preview appears/changes.
    const activePreview =
      ctrlSnap.prediction.state === 'Streaming' || ctrlSnap.prediction.state === 'Ready'
        ? ctrlSnap.prediction.preview
        : null
    const selectedCandidate = activePreview
      ? activePreview.candidates.find(c => c.index === activePreview.selectedIndex) ?? null
      : null
    const canShowGhost =
      configEnabled &&
      phase === 'plain' &&
      !hasClaim &&
      draft === '' &&
      !running &&
      !menuActive &&
      selectedCandidate !== null

    React.useEffect(() => {
      if (!canShowGhost) {
        setGeometry(null)
        return
      }
      const id = requestAnimationFrame(() => {
        setGeometry(measureEmptyGhostGeometry(overlayRef.current, editorRef.current, scrollRef.current))
      })
      return () => cancelAnimationFrame(id)
    }, [canShowGhost, selectedCandidate?.text, activePreview?.candidates.length])

    const notice = ctrlSnap.statusNotice
    const selectedPos =
      activePreview && selectedCandidate
        ? activePreview.candidates.findIndex(c => c.index === selectedCandidate.index) + 1
        : 0

    return (
      <div ref={overlayRef} className="nextcue-overlay-root" data-nextcue-overlay="true">
        {canShowGhost && activePreview && selectedCandidate && geometry && (
          <div
            className="nextcue-ghost-clip"
            aria-hidden="true"
            style={{
              top: `${geometry.clipTop}px`,
              left: `${geometry.clipLeft}px`,
              width: `${geometry.clipWidth}px`,
              height: `${geometry.clipHeight}px`,
            }}
          >
            <div
              className="nextcue-ghost-text"
              data-nextcue-empty-ghost="true"
              aria-hidden="true"
              style={{
                top: `${geometry.textTop}px`,
                left: `${geometry.textLeft}px`,
                width: `${geometry.textWidth}px`,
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
              {selectedCandidate.text.slice(activePreview.consumed)}
            </div>
          </div>
        )}

        {canShowGhost && activePreview && activePreview.candidates.length > 1 && (
          <div className="nextcue-multi-badge" aria-hidden="true">
            {t('overlay.hint.multi', {
              current: selectedPos || 1,
              total: activePreview.candidates.length,
            })}
          </div>
        )}

        {notice && (
          <div className="nextcue-status-bar" role="status" aria-live="polite" data-nextcue-status={notice.code}>
            <span>
              {t(`overlay.notice.${notice.code}`, {
                provider: notice.route.provider,
                model: notice.route.model,
              })}
            </span>
            <button
              type="button"
              className="nextcue-status-dismiss"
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
