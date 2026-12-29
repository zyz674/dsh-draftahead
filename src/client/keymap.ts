// Editor-scoped keymap, 5-layer Chinese IME guard, strict DSH yield matrix,
// custom shortcut recording/validation, and advisory host describeBinding bridge.
import { ACTIONS, DEFAULT_SHORTCUTS } from '../shared/constants.ts'
import type { Platform, ShortcutAction } from '../shared/contracts.ts'
import type { HostShortcutBinding, HostShortcutModifier, ShortcutsClientService } from './dsh.ts'

export const IME_POST_COMPOSITION_GUARD_MS = 50

export type KeyEventLike = {
  readonly key: string
  readonly code?: string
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
  | { readonly kind: 'action'; readonly action: ShortcutAction }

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
  readonly allowManualEmpty?: boolean | undefined
  readonly allowManualDraft?: boolean | undefined
  readonly now: number
  readonly event: KeyEventLike
}

export type ShortcutValidationError =
  | 'modifier_only'
  | 'forbidden_key'
  | 'forbidden_enter'
  | 'needs_modifier'
  | 'altgraph_forbidden'
  | 'invalid_format'
  | 'self_conflict'

export type ShortcutAdvisory = {
  readonly macosSpaceSwitch?: boolean
  readonly hostIssue?: string | null
  readonly hostConflicts?: readonly string[]
}

export type ShortcutValidationResult =
  | { readonly ok: true; readonly binding: string; readonly advisory: ShortcutAdvisory }
  | {
      readonly ok: false
      readonly error: ShortcutValidationError
      readonly conflictAction?: ShortcutAction
    }

const MODIFIER_KEYS = new Set([
  'control',
  'ctrl',
  'alt',
  'option',
  'shift',
  'meta',
  'os',
  'command',
  'cmd',
  'altgraph',
  'dead',
  'process',
  'unidentified',
  'capslock',
  'numlock',
  'scrolllock',
])

const FORBIDDEN_KEYS = new Set(['backspace', 'delete', 'space', 'altgraph', '+'])

const CANONICAL_KEY_LABELS: Record<string, string> = {
  tab: 'Tab',
  escape: 'Escape',
  esc: 'Escape',
  enter: 'Enter',
  return: 'Enter',
  arrowup: 'ArrowUp',
  arrowdown: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  arrowright: 'ArrowRight',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  insert: 'Insert',
  space: 'Space',
  backspace: 'Backspace',
  delete: 'Delete',
  altgraph: 'AltGraph',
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
  if (key === ' ') return 'space'
  if (key === 'Esc') return 'escape'
  if (key === 'Return') return 'enter'
  return key.toLowerCase()
}

function canonicalizeKeyName(rawKey: string): string {
  if (rawKey === ' ') return 'Space'
  const lower = rawKey.toLowerCase()
  if (Object.hasOwn(CANONICAL_KEY_LABELS, lower)) {
    return CANONICAL_KEY_LABELS[lower]!
  }
  if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(rawKey)) {
    return rawKey.toUpperCase()
  }
  if ([...rawKey].length === 1) {
    return rawKey.toUpperCase()
  }
  return rawKey
}

export function normalizeShortcutSignature(binding: string): string | null {
  const trimmed = binding.trim()
  if (!trimmed || trimmed.endsWith('+')) return null
  const parts = trimmed.split('+')
  if (parts.some(part => !part)) return null
  const rawKey = parts.pop()!
  const lowerKey = normalizeEventKey(rawKey)
  const mods: string[] = []
  for (const part of parts) {
    const lower = part.toLowerCase()
    if (lower === 'ctrl' || lower === 'control') mods.push('ctrl')
    else if (lower === 'alt' || lower === 'option') mods.push('alt')
    else if (lower === 'shift') mods.push('shift')
    else if (lower === 'meta' || lower === 'cmd' || lower === 'command') mods.push('meta')
    else return null
  }
  if (new Set(mods).size !== mods.length) return null
  return [...mods.sort(), lowerKey].join('+')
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

export function toHostShortcutBinding(binding: string): HostShortcutBinding | null {
  const trimmed = binding.trim()
  if (!trimmed) return null
  const parts = trimmed.split('+').filter(Boolean)
  if (parts.length === 0) return null
  const rawKey = parts.pop()!
  const modifiers: HostShortcutModifier[] = []
  for (const part of parts) {
    const lower = part.toLowerCase()
    if (lower === 'ctrl' || lower === 'control') modifiers.push('control')
    else if (lower === 'alt' || lower === 'option') modifiers.push('alt')
    else if (lower === 'shift') modifiers.push('shift')
    else if (lower === 'meta' || lower === 'cmd' || lower === 'command') modifiers.push('meta')
    else return null
  }

  const lowerKey = normalizeEventKey(rawKey)
  let code: string | null = null
  if (lowerKey === 'tab') code = 'Tab'
  else if (lowerKey === 'escape') code = 'Escape'
  else if (lowerKey === 'enter') code = 'Enter'
  else if (lowerKey === 'arrowup') code = 'ArrowUp'
  else if (lowerKey === 'arrowdown') code = 'ArrowDown'
  else if (lowerKey === 'arrowleft') code = 'ArrowLeft'
  else if (lowerKey === 'arrowright') code = 'ArrowRight'
  else if (lowerKey === 'space') code = 'Space'
  else if (lowerKey === 'backspace') code = 'Backspace'
  else if (lowerKey === 'delete') code = 'Delete'
  else if (/^[a-z]$/.test(lowerKey)) code = `Key${lowerKey.toUpperCase()}`
  else if (/^[0-9]$/.test(lowerKey)) code = `Digit${lowerKey}`
  else if (/^f([1-9]|1[0-9]|2[0-4])$/.test(lowerKey)) code = lowerKey.toUpperCase()
  else if (rawKey === '/') code = 'Slash'
  else if (rawKey === ',') code = 'Comma'
  else if (rawKey === '.') code = 'Period'
  else if (rawKey === '\\') code = 'Backslash'
  else if (rawKey === '`') code = 'Backquote'
  else if (rawKey === '-') code = 'Minus'
  else if (rawKey === '=') code = 'Equal'
  else if (rawKey === '[') code = 'BracketLeft'
  else if (rawKey === ']') code = 'BracketRight'
  else if (rawKey === ';') code = 'Semicolon'
  else if (rawKey === '\'') code = 'Quote'

  if (!code) return null
  return { code, modifiers }
}

export function queryHostShortcutAdvisory(
  binding: string,
  hostShortcuts?: ShortcutsClientService | null,
): { readonly hostIssue?: string | null; readonly hostConflicts?: readonly string[] } {
  if (!hostShortcuts?.describeBinding) return {}
  const hostBinding = toHostShortcutBinding(binding)
  if (!hostBinding) return {}
  try {
    const described = hostShortcuts.describeBinding(hostBinding)
    return {
      hostIssue: described.issue ?? null,
      hostConflicts: Array.isArray(described.conflicts) ? described.conflicts : [],
    }
  } catch {
    return {}
  }
}

export function buildShortcutFromKeyEvent(event: KeyEventLike):
  | { readonly ok: true; readonly binding: string }
  | { readonly ok: false; readonly error: ShortcutValidationError } {
  if (event.getModifierState?.('AltGraph')) {
    return { ok: false, error: 'altgraph_forbidden' }
  }
  const rawKey = event.key
  const lowerKey = normalizeEventKey(rawKey)
  if (!rawKey || MODIFIER_KEYS.has(lowerKey)) {
    return { ok: false, error: 'modifier_only' }
  }

  // On macOS Option+letter can produce composed symbols (e.g. Option+K -> ˚); fall back to physical code when safe.
  let keyLabel = canonicalizeKeyName(rawKey)
  if (event.altKey && event.code) {
    if (/^Key([A-Z])$/.test(event.code)) {
      keyLabel = event.code.slice(3)
    } else if (/^Digit([0-9])$/.test(event.code)) {
      keyLabel = event.code.slice(5)
    }
  }

  const mods: string[] = []
  if (event.ctrlKey) mods.push('Ctrl')
  if (event.altKey) mods.push('Alt')
  if (event.shiftKey) mods.push('Shift')
  if (event.metaKey) mods.push('Meta')
  return { ok: true, binding: [...mods, keyLabel].join('+') }
}

export function validateShortcutBinding(
  rawBinding: string,
  options: {
    readonly platform: Platform
    readonly action: ShortcutAction
    readonly currentPlatformBindings: Readonly<Record<ShortcutAction, string | null>>
    readonly hostShortcuts?: ShortcutsClientService | null
  },
): ShortcutValidationResult {
  const trimmed = rawBinding.trim()
  if (!trimmed || /\s/.test(trimmed) || trimmed.endsWith('+')) {
    return { ok: false, error: 'invalid_format' }
  }

  const rawParts = trimmed.split('+')
  if (rawParts.some(p => !p)) return { ok: false, error: 'invalid_format' }
  const rawKey = rawParts.pop()!
  const lowerKey = normalizeEventKey(rawKey)

  if (MODIFIER_KEYS.has(lowerKey)) {
    if (lowerKey === 'altgraph') return { ok: false, error: 'altgraph_forbidden' }
    return { ok: false, error: 'modifier_only' }
  }

  const modFlags = { ctrl: false, alt: false, shift: false, meta: false }
  for (const part of rawParts) {
    const lower = part.toLowerCase()
    if (lower === 'altgraph') return { ok: false, error: 'altgraph_forbidden' }
    if (lower === 'ctrl' || lower === 'control') {
      if (modFlags.ctrl) return { ok: false, error: 'invalid_format' }
      modFlags.ctrl = true
    } else if (lower === 'alt' || lower === 'option') {
      if (modFlags.alt) return { ok: false, error: 'invalid_format' }
      modFlags.alt = true
    } else if (lower === 'shift') {
      if (modFlags.shift) return { ok: false, error: 'invalid_format' }
      modFlags.shift = true
    } else if (lower === 'meta' || lower === 'cmd' || lower === 'command') {
      if (modFlags.meta) return { ok: false, error: 'invalid_format' }
      modFlags.meta = true
    } else {
      return { ok: false, error: 'invalid_format' }
    }
  }

  if (FORBIDDEN_KEYS.has(lowerKey)) {
    return { ok: false, error: 'forbidden_key' }
  }
  if (lowerKey === 'enter' && !modFlags.alt) {
    return { ok: false, error: 'forbidden_enter' }
  }
  if ([...lowerKey].length === 1 && !modFlags.ctrl && !modFlags.alt && !modFlags.meta) {
    return { ok: false, error: 'needs_modifier' }
  }

  const canonicalMods: string[] = []
  if (modFlags.ctrl) canonicalMods.push('Ctrl')
  if (modFlags.alt) canonicalMods.push('Alt')
  if (modFlags.shift) canonicalMods.push('Shift')
  if (modFlags.meta) canonicalMods.push('Meta')
  const canonicalBinding = [...canonicalMods, canonicalizeKeyName(rawKey)].join('+')
  const candidateSig = normalizeShortcutSignature(canonicalBinding)
  if (!candidateSig) return { ok: false, error: 'invalid_format' }

  for (const otherAction of ACTIONS) {
    if (otherAction === options.action) continue
    const otherBinding = options.currentPlatformBindings[otherAction]
    if (!otherBinding) continue
    if (normalizeShortcutSignature(otherBinding) === candidateSig) {
      return { ok: false, error: 'self_conflict', conflictAction: otherAction }
    }
  }

  const hostInfo = queryHostShortcutAdvisory(canonicalBinding, options.hostShortcuts)
  const macosSpaceSwitch =
    options.platform === 'macos' &&
    (candidateSig === 'ctrl+arrowright' || candidateSig === 'ctrl+arrowleft')

  return {
    ok: true,
    binding: canonicalBinding,
    advisory: {
      ...(macosSpaceSwitch ? { macosSpaceSwitch: true } : {}),
      ...(hostInfo.hostIssue !== undefined ? { hostIssue: hostInfo.hostIssue } : {}),
      ...(hostInfo.hostConflicts !== undefined ? { hostConflicts: hostInfo.hostConflicts } : {}),
    },
  }
}

export function formatShortcutForDisplay(binding: string | null, platform: Platform): string {
  if (!binding) return ''
  const parts = binding.split('+').filter(Boolean)
  return parts
    .map(part => {
      const lower = part.toLowerCase()
      if (lower === 'ctrl' || lower === 'control') return platform === 'macos' ? 'Control' : 'Ctrl'
      if (lower === 'alt' || lower === 'option') return platform === 'macos' ? 'Option' : 'Alt'
      if (lower === 'meta' || lower === 'cmd' || lower === 'command') return platform === 'macos' ? 'Cmd' : 'Meta'
      if (lower === 'shift') return 'Shift'
      if (lower === 'enter') return platform === 'macos' ? 'Return' : 'Enter'
      if (lower === 'escape') return 'Esc'
      if (lower === 'arrowright') return '→'
      if (lower === 'arrowleft') return '←'
      if (lower === 'arrowdown') return '↓'
      if (lower === 'arrowup') return '↑'
      return part
    })
    .join(' + ')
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

  // Priority 5 & 6: Manual trigger (empty box next_message OR non-empty draft_continuation, never while running).
  const manualBinding = resolve('manual')
  const allowManual =
    input.draft === ''
      ? (input.allowManualEmpty ?? true)
      : (input.allowManualDraft ?? false) && /\S/u.test(input.draft)
  if (!input.sessionRunning && allowManual && manualBinding && matchShortcutBinding(event, manualBinding)) {
    // Extra defense when manual uses Enter: never match if Meta or Shift is accidentally pressed.
    if (normalizeEventKey(event.key) !== 'enter' || (!event.metaKey && !event.shiftKey)) {
      return { kind: 'action', action: 'manual' }
    }
  }

  // Empty preview yields Tab / Partial / Escape / cycling completely.
  if (!input.hasPreview) {
    return { kind: 'yield' }
  }

  if (matchShortcutBinding(event, resolve('accept'))) {
    return { kind: 'action', action: 'accept' }
  }

  if (matchShortcutBinding(event, resolve('partial'))) {
    return { kind: 'action', action: 'partial' }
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
