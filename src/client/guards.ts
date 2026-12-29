// Lightweight zero-dependency runtime guards for Client HTTP & NDJSON responses.
// Never import values from ../shared/contracts.ts (that would bundle Zod into dist/client.js).
import {
  ACTIONS,
  GENERAL_FAILURE_CODES,
  LIMITS,
  PLATFORMS,
  REASONING_OFF_STATES,
  ROUTE_FAILURE_CODES,
  TURN_PHASES,
} from '../shared/constants.ts'
import type {
  ApiFailure,
  LineConfig,
  ModelChoice,
  ModelRef,
  NextCueConfig,
  Permissions,
  PredictionFrame,
  PrivacyMode,
  RequestKey,
  SettingsSnapshot,
  TurnAnchor,
  TurnPhase,
} from '../shared/contracts.ts'

const GENERAL_FAILURE_SET: ReadonlySet<string> = new Set(GENERAL_FAILURE_CODES)
const ROUTE_FAILURE_SET: ReadonlySet<string> = new Set(ROUTE_FAILURE_CODES)
const REASONING_OFF_SET: ReadonlySet<string> = new Set(REASONING_OFF_STATES)
const TURN_PHASE_SET: ReadonlySet<string> = new Set(TURN_PHASES)
const PERFORMANCE_SET: ReadonlySet<string> = new Set(['fast', 'balanced', 'quality', 'custom'])
const PRIVACY_MODE_SET: ReadonlySet<string> = new Set(['strict', 'standard', 'personalized'])

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

export function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && /^\S(?:.*\S)?$/u.test(value)
}

function hasExactKeys(obj: Record<string, unknown>, allowed: readonly string[]): boolean {
  const keys = Object.keys(obj)
  if (keys.length !== allowed.length) return false
  for (const key of allowed) {
    if (!Object.hasOwn(obj, key)) return false
  }
  return true
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

export function isModelRef(value: unknown): value is ModelRef {
  if (!isPlainObject(value)) return false
  return hasExactKeys(value, ['provider', 'model']) && isId(value.provider) && isId(value.model)
}

export function isApiFailure(value: unknown): value is ApiFailure {
  if (!isPlainObject(value) || typeof value.code !== 'string') return false
  if (GENERAL_FAILURE_SET.has(value.code)) {
    return hasExactKeys(value, ['code'])
  }
  if (ROUTE_FAILURE_SET.has(value.code)) {
    return hasExactKeys(value, ['code', 'route']) && isModelRef(value.route)
  }
  return false
}

export function isRouteFailure(
  failure: ApiFailure,
): failure is Extract<ApiFailure, { route: ModelRef }> {
  return ROUTE_FAILURE_SET.has(failure.code)
}

export function isModelChoice(value: unknown): value is ModelChoice {
  if (!isPlainObject(value)) return false
  const keys = Object.keys(value)
  if (keys.length !== 3 && keys.length !== 4) return false
  if (!isId(value.provider) || !isId(value.model)) return false
  if (typeof value.reasoningOff !== 'string' || !REASONING_OFF_SET.has(value.reasoningOff)) return false
  if (keys.length === 4) {
    if (!Object.hasOwn(value, 'label')) return false
    if (typeof value.label !== 'string' || !/\S/.test(value.label)) return false
  }
  return true
}

export function isModelsResponse(
  value: unknown,
): value is { current: ModelChoice | null; choices: ModelChoice[] } {
  if (!isPlainObject(value) || !hasExactKeys(value, ['current', 'choices'])) return false
  if (value.current !== null && !isModelChoice(value.current)) return false
  if (!Array.isArray(value.choices)) return false
  return value.choices.every(isModelChoice)
}

export function isTurnAnchor(
  value: unknown,
  expected: { sessionId: string; viewId: string; phase: TurnPhase },
): value is TurnAnchor {
  if (!isPlainObject(value)) return false
  if (!hasExactKeys(value, ['sessionId', 'viewId', 'phase', 'turnId', 'policyRev'])) return false
  if (typeof value.phase !== 'string' || !TURN_PHASE_SET.has(value.phase)) return false
  return (
    value.sessionId === expected.sessionId &&
    value.viewId === expected.viewId &&
    value.phase === expected.phase &&
    isId(value.turnId) &&
    isId(value.policyRev)
  )
}

function matchesRequestKey(obj: Record<string, unknown>, key: RequestKey): boolean {
  return (
    obj.requestId === key.requestId &&
    obj.viewId === key.viewId &&
    obj.sessionId === key.sessionId &&
    obj.turnId === key.turnId &&
    obj.policyRev === key.policyRev &&
    obj.draftRev === key.draftRev
  )
}

const REQUEST_KEY_FIELDS = ['requestId', 'viewId', 'sessionId', 'turnId', 'policyRev', 'draftRev'] as const

export function isPredictionFrame(value: unknown, expectedKey: RequestKey): value is PredictionFrame {
  if (!isPlainObject(value) || !matchesRequestKey(value, expectedKey)) return false
  if (typeof value.type !== 'string') return false

  switch (value.type) {
    case 'candidate': {
      if (!hasExactKeys(value, [...REQUEST_KEY_FIELDS, 'type', 'index', 'text'])) return false
      if (value.index !== 0 && value.index !== 1 && value.index !== 2) return false
      return typeof value.text === 'string' && /\S/.test(value.text)
    }
    case 'none':
      return hasExactKeys(value, [...REQUEST_KEY_FIELDS, 'type'])
    case 'done': {
      if (!hasExactKeys(value, [...REQUEST_KEY_FIELDS, 'type', 'count'])) return false
      return isPositiveInt(value.count) && value.count <= LIMITS.maxCandidates
    }
    case 'error': {
      if (typeof value.code !== 'string') return false
      if (GENERAL_FAILURE_SET.has(value.code)) {
        return hasExactKeys(value, [...REQUEST_KEY_FIELDS, 'type', 'code'])
      }
      if (ROUTE_FAILURE_SET.has(value.code)) {
        return hasExactKeys(value, [...REQUEST_KEY_FIELDS, 'type', 'code', 'route']) && isModelRef(value.route)
      }
      return false
    }
    default:
      return false
  }
}

function isLineConfig(value: unknown): value is LineConfig {
  if (!isPlainObject(value)) return false
  if (
    typeof value.enabled !== 'boolean' ||
    typeof value.nextMessage !== 'boolean' ||
    typeof value.draftContinuation !== 'boolean' ||
    !isPositiveInt(value.debounceMs) ||
    (value.maxCandidates !== 1 && value.maxCandidates !== 2 && value.maxCandidates !== 3) ||
    typeof value.performance !== 'string' ||
    !PERFORMANCE_SET.has(value.performance) ||
    !isPlainObject(value.route)
  ) {
    return false
  }
  const route = value.route
  if (route.kind === 'follow_session') return hasExactKeys(route, ['kind'])
  if (route.kind === 'fixed') {
    return hasExactKeys(route, ['kind', 'provider', 'model']) && isId(route.provider) && isId(route.model)
  }
  return false
}

function isPermissions(value: unknown): value is Permissions {
  if (!isPlainObject(value)) return false
  return (
    typeof value.sessionContext === 'boolean' &&
    typeof value.globalPreferences === 'boolean' &&
    typeof value.projectPreferences === 'boolean' &&
    typeof value.draft === 'boolean' &&
    typeof value.historyAnalysis === 'boolean' &&
    typeof value.historyToModel === 'boolean' &&
    typeof value.feedbackLearning === 'boolean' &&
    typeof value.feedbackToModel === 'boolean'
  )
}

function isPrivacyConfig(value: unknown): value is NextCueConfig['privacy'] {
  if (!isPlainObject(value)) return false
  if (typeof value.mode !== 'string' || !PRIVACY_MODE_SET.has(value.mode)) return false
  if (!isPermissions(value.permissions)) return false
  if (
    value.mode === 'strict' &&
    (value.permissions.globalPreferences ||
      value.permissions.projectPreferences ||
      value.permissions.draft ||
      value.permissions.historyAnalysis ||
      value.permissions.historyToModel ||
      value.permissions.feedbackLearning ||
      value.permissions.feedbackToModel)
  ) {
    return false
  }
  if (!Array.isArray(value.authorizedProviders) || !value.authorizedProviders.every(isId)) return false
  if (!Array.isArray(value.approvedFallbacks)) return false
  for (const item of value.approvedFallbacks) {
    if (
      !isPlainObject(item) ||
      !hasExactKeys(item, ['provider', 'fromModel', 'toModel']) ||
      !isId(item.provider) ||
      !isId(item.fromModel) ||
      !isId(item.toModel)
    ) {
      return false
    }
  }
  return true
}

function isLocalConfig(value: unknown): value is NextCueConfig['local'] {
  if (!isPlainObject(value)) return false
  if (
    !isPlainObject(value.shortcuts) ||
    !isPlainObject(value.custom) ||
    typeof value.learningPaused !== 'boolean' ||
    !isPositiveInt(value.maxGlobalRules) ||
    !isPositiveInt(value.maxProjectRules)
  ) {
    return false
  }
  for (const platform of PLATFORMS) {
    const map = value.shortcuts[platform]
    if (!isPlainObject(map)) return false
    for (const action of ACTIONS) {
      const binding = map[action]
      if (binding !== null && !isId(binding)) return false
    }
  }
  const custom = value.custom
  if (
    !isPositiveInt(custom.inputTokens) ||
    !isPositiveInt(custom.outputTokens) ||
    (custom.temperature !== null && (typeof custom.temperature !== 'number' || !Number.isFinite(custom.temperature))) ||
    !isPositiveInt(custom.timeoutMs) ||
    custom.timeoutMs > LIMITS.timeoutMs
  ) {
    return false
  }
  if (value.budget !== null && !isPlainObject(value.budget)) return false
  return true
}

export function isSettingsSnapshot(value: unknown): value is SettingsSnapshot {
  if (!isPlainObject(value) || !hasExactKeys(value, ['policyRev', 'config', 'canEditLine'])) return false
  if (!isId(value.policyRev) || typeof value.canEditLine !== 'boolean' || !isPlainObject(value.config)) return false
  const config = value.config
  if (!hasExactKeys(config, ['line', 'local', 'privacy'])) return false
  return isLineConfig(config.line) && isLocalConfig(config.local) && isPrivacyConfig(config.privacy)
}

export function isValidDraftRev(value: unknown): value is number {
  return isNonNegativeInt(value)
}

export type PrivacyModeCheck = PrivacyMode
