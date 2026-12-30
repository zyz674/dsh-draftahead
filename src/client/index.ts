// DraftAhead Client Cordis extension entry (./client -> dist/client.js).
// Keep React resolved through ./react.ts so host require('react') runs once and never pulls react/jsx-runtime.
import './react.ts'
import { createClientApi } from './api.ts'
import { PluginConflictMonitor } from './conflicts.ts'
import type {
  ClientContext,
  ObservableSnapshot,
  RemoteClientService,
  ShortcutsClientService,
  TriggerMenuState,
} from './dsh.ts'
import { EN_DICT, LOCALE_NS, ZH_DICT } from './i18n.ts'
import { createOverlayView } from './OverlayView.tsx'
import { createSettingsView } from './SettingsView.tsx'
import { DraftAheadClientStore } from './store.ts'
import { installDraftAheadStyles } from './styles.ts'

export const name = 'dsh-draftahead'

export function apply(ctx: ClientContext) {
  const lifetime = new AbortController()
  ctx.effect(() => () => lifetime.abort(), 'draftahead: requests')
  const api = createClientApi(undefined, lifetime.signal)
  const store = new DraftAheadClientStore(api)

  ctx.effect(() => () => store.dispose(), 'draftahead: store')
  ctx.effect(() => installDraftAheadStyles(), 'draftahead: styles')

  ctx.inject(['slots', 'locale'], scope => {
    const slots = scope.slots
    const locale = scope.locale
    if (!slots || !locale) return

    scope.effect(
      () => locale.register(LOCALE_NS, { zh: ZH_DICT, en: EN_DICT }),
      'draftahead: locale',
    )
    const boundT = locale.bind(LOCALE_NS)

    let liveRemote: RemoteClientService | undefined
    let liveShortcuts: ShortcutsClientService | undefined

    const conflictMonitor = new PluginConflictMonitor(
      () => liveRemote,
      slots,
    )
    scope.effect(() => conflictMonitor.bindSlotSubscription(), 'draftahead: conflict-slots')
    scope.effect(() => () => conflictMonitor.dispose(), 'draftahead: conflict-monitor')

    // Optional Cordis services MUST be bound through child inject scopes so Cordis authorizes
    // property access (e.g. remote:pluginInventory, shortcuts) without blocking core UI if absent.
    scope.inject(['remote', 'remote:pluginInventory'], remoteScope => {
      const boundRemote = remoteScope.remote
      if (!boundRemote) return
      liveRemote = boundRemote
      void conflictMonitor.refresh().catch(() => {})
      remoteScope.effect(() => () => {
        if (liveRemote === boundRemote) liveRemote = undefined
      }, 'draftahead: optional-remote-inventory')
    })

    scope.inject(['shortcuts'], shortcutScope => {
      const boundShortcuts = shortcutScope.shortcuts
      if (!boundShortcuts) return
      liveShortcuts = boundShortcuts
      shortcutScope.effect(() => () => {
        if (liveShortcuts === boundShortcuts) liveShortcuts = undefined
      }, 'draftahead: optional-shortcuts')
    })

    const SettingsView = createSettingsView(api, store, boundT, {
      conflictMonitor,
      getHostShortcuts: () => liveShortcuts,
    })
    slots.inject('settings.section', () =>
      slots.register(
        {
          name: 'settings.section',
          id: 'draftahead',
          order: 85,
          label: () => boundT('nav'),
          locale: LOCALE_NS,
        },
        SettingsView,
      ),
    )

    scope.inject(['sessions', 'inputTriggers'], overlayScope => {
      const overlaySlots = overlayScope.slots
      if (!overlaySlots) return
      const OverlayView = createOverlayView(api, store, boundT)
      overlaySlots.inject('conversation.input.overlay', () =>
        overlaySlots.register(
          {
            name: 'conversation.input.overlay',
            id: 'draftahead-overlay',
            order: 10,
            locale: LOCALE_NS,
            inject: (sessionId: string) => {
              let triggerMenu: ObservableSnapshot<TriggerMenuState> | null = null
              try {
                const actx = overlayScope.sessions?.scope(sessionId)
                if (actx !== undefined) {
                  triggerMenu = overlayScope.inputTriggers?.sessionOf(actx)?.menu ?? null
                }
              } catch {
                triggerMenu = null
              }
              return { triggerMenu }
            },
          },
          OverlayView,
        ),
      )
    })
  })
}
