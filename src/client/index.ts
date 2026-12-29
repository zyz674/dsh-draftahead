// NextCue Client Cordis extension entry (./client -> dist/client.js).
// Keep React resolved through ./react.ts so host require('react') runs once and never pulls react/jsx-runtime.
import './react.ts'
import { createClientApi } from './api.ts'
import type { ClientContext, ObservableSnapshot, TriggerMenuState } from './dsh.ts'
import { EN_DICT, LOCALE_NS, ZH_DICT } from './i18n.ts'
import { createOverlayView } from './OverlayView.tsx'
import { createSettingsView } from './SettingsView.tsx'
import { NextCueClientStore } from './store.ts'
import { installNextCueStyles } from './styles.ts'

export const name = 'dsh-nextcue'

export function apply(ctx: ClientContext) {
  const api = createClientApi()
  const store = new NextCueClientStore(api)

  ctx.effect(() => () => store.dispose(), 'nextcue: store')
  ctx.effect(() => installNextCueStyles(), 'nextcue: styles')

  ctx.inject(['slots', 'locale'], scope => {
    const slots = scope.slots
    const locale = scope.locale
    if (!slots || !locale) return

    scope.effect(
      () => locale.register(LOCALE_NS, { zh: ZH_DICT, en: EN_DICT }),
      'nextcue: locale',
    )
    const boundT = locale.bind(LOCALE_NS)

    const SettingsView = createSettingsView(api, store, boundT)
    slots.inject('settings.section', () =>
      slots.register(
        {
          name: 'settings.section',
          id: 'nextcue',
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
            id: 'nextcue-overlay',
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
