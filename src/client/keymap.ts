// Editor-scoped keymap, 5-layer Chinese IME guard, and strict DSH yield matrix.
import { DEFAULT_SHORTCUTS } from '../shared/constants.ts'
import type { Platform, ShortcutAction } from '../shared/contracts.ts'

export const IME_POST_COMPOSITION_GUARD_MS = 50

export type KeyEventLike = {
  readonly key: string
  readonly keyCode?: number
  readonly ctrlKey: boolean
  readonly altKey: boolean
  readonly shiftKey: boolean
  readonly metaKey: boolean
  readonly isComposing?: boolean
  readonly defaultPrevented?: boolean
  getModifierState?: (key: string) => boolean
}

export type ImeTrackerState = {
  composing: boolean
  lastCompositionEndAt: number
}

export type EditorAttributeProbe = {
  hasAttribute(name: string): boolean
}

export type KeyDecision =
  | { readonly kind: 'yield' }
  | { readonly kind: 'action'; readonly action: 'accept' | 'dismiss' | 'next' | 'previous' | 'manual' }

export type KeyEvaluationInput = {
  readonly enabled: boolean
  readonly phase: string
  readonly hasClaim: boolean
  readonly isFocused: boolean
  readonly sessionRunning: boolean
  readonly draft: string
  readonly hasPreview: boolean
  readonly candidateCount: number
  readonly menuOpenOrUnknown: boolean
  readonly hasTriggerMenuDom: boolean
  readonly imeState: ImeTrackerState
  readonly editorEl: EditorAttributeProbe | null
  readonly platform: Platform
  readonly shortcuts?: Partial<Record<ShortcutAction, string | null>> | undefined
  readonly now: number
  readonly event: KeyEventLike
}

export function detectPlatform(platformHint?: string): Platform {
  const hint = (
    platformHint ??
    (typeof navigator !== 'undefined' ? `${navigator.platform ?? ''} ${navigator.userAgent ?? ''}` : '')
  ).toLowerCase()
  if (hint.includes('mac') || hint.includes('darwin')) return 'macos'
  if (hint.includes('win')) return 'windows'
  return 'linux'
}

export function isImeComposing(
  imeState: ImeTrackerState,
  event: KeyEventLike,
  editorEl: EditorAttributeProbe | null,
  now: number,
): boolean {
  // 5-layer Chinese IME protection (01 §7.2):
  // 1. Lexical root attribute presence (NOT attribute value)
  if (editorEl?.hasAttribute('data-composer-composing')) return true
  // 2. Local compositionstart/compositionend flag on bound editor
  if (imeState.composing) return true
  // 3. Native KeyboardEvent.isComposing
  if (event.isComposing === true) return true
  // 4. Legacy / Chromium IME keyCode 229 or key 'Process'
  if (event.keyCode === 229 || event.key === 'Process') return true
  // 5. 50ms late-key guard window after compositionend (Sogou / WeChat / MS Pinyin)
  if (imeState.lastCompositionEndAt > 0 && now - imeState.lastCompositionEndAt < IME_POST_COMPOSITION_GUARD_MS) {
    return true
  }
  return false
}

export function isForbiddenSendOrAltGraphEvent(event: KeyEventLike): boolean {
  if (event.getModifierState?.('AltGraph')) return true
  const normalizedKey = event.key.toLowerCase()
  if (normalizedKey === 'altgraph') return true
  // Bare Enter, Shift+Enter, Ctrl+Enter, Meta+Enter (any Enter without Alt) are strict send-key redlines.
  if (normalizedKey === 'enter' && !event.altKey) return true
  return false
}

function normalizeEventKey(key: string): string {
  if (key === 'Esc') return 'escape'
  if (key === 'Return') return 'enter'
  return key.toLowerCase()
}

export function matchShortcutBinding(event: KeyEventLike, binding: string | null | undefined): boolean {
  if (!binding) return false
  if (event.getModifierState?.('AltGraph')) return false
  const parts = binding.trim().split('+').filter(Boolean)
  if (parts.length === 0) return false
  const rawKey = parts[parts.length - 1]
  if (!rawKey) return false

  let needCtrl = false
  let needAlt = false
  let needShift = false
  let needMeta = false

  for (let i = 0; i < parts.length - 1; i++) {
    const mod = parts[i]?.toLowerCase()
    if (mod === 'ctrl' || mod === 'control') needCtrl = true
    else if (mod === 'alt' || mod === 'option') needAlt = true
    else if (mod === 'shift') needShift = true
    else if (mod === 'meta' || mod === 'cmd' || mod === 'command') needMeta = true
    else return false
  }

  if (
    event.ctrlKey !== needCtrl ||
    event.altKey !== needAlt ||
    event.shiftKey !== needShift ||
    event.metaKey !== needMeta
  ) {
    return false
  }

  return normalizeEventKey(event.key) === normalizeEventKey(rawKey)
}

export function evaluateOverlayKeydown(input: KeyEvaluationInput): KeyDecision {
  const { event } = input

  // Priority 1: disabled, non-plain, claimed, unfocused, or already handled.
  if (!input.enabled || input.phase !== 'plain' || input.hasClaim || !input.isFocused || event.defaultPrevented) {
    return { kind: 'yield' }
  }

  // Priority 2: 5-layer Chinese IME protection.
  if (isImeComposing(input.imeState, event, input.editorEl, input.now)) {
    return { kind: 'yield' }
  }

  // Priority 3: Native / or @ trigger menu (including pending) or unknown menu state.
  if (input.menuOpenOrUnknown || input.hasTriggerMenuDom) {
    return { kind: 'yield' }
  }

  // Priority 4: Running Escape (yield to native stop shortcut) and send-key / AltGraph redlines.
  if (input.sessionRunning && normalizeEventKey(event.key) === 'escape') {
    return { kind: 'yield' }
  }
  if (isForbiddenSendOrAltGraphEvent(event)) {
    return { kind: 'yield' }
  }

  const defaults = DEFAULT_SHORTCUTS[input.platform]
  const resolve = (action: ShortcutAction): string | null =>
    input.shortcuts && Object.hasOwn(input.shortcuts, action)
      ? (input.shortcuts[action] ?? null)
      : defaults[action]

  // Priority 5 & 6: Manual empty-box trigger (Phase 1 focuses on empty box, never while running).
  const manualBinding = resolve('manual')
  if (
    !input.sessionRunning &&
    input.draft === '' &&
    manualBinding &&
    matchShortcutBinding(event, manualBinding)
  ) {
    // Extra defense: never match if Meta or Shift is accidentally pressed alongside Enter.
    if (!event.metaKey && !event.shiftKey) {
      return { kind: 'action', action: 'manual' }
    }
  }

  // Empty preview yields Tab / Escape / cycling completely.
  if (!input.hasPreview) {
    return { kind: 'yield' }
  }

  if (matchShortcutBinding(event, resolve('accept'))) {
    return { kind: 'action', action: 'accept' }
  }

  if (!input.sessionRunning && matchShortcutBinding(event, resolve('dismiss'))) {
    return { kind: 'action', action: 'dismiss' }
  }

  if (input.candidateCount > 1) {
    if (matchShortcutBinding(event, resolve('next'))) {
      return { kind: 'action', action: 'next' }
    }
    if (matchShortcutBinding(event, resolve('previous'))) {
      return { kind: 'action', action: 'previous' }
    }
  }

  return { kind: 'yield' }
}
