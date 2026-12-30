// Lightweight zero-dependency runtime guards for Client HTTP & NDJSON responses.
// Never import values from ../shared/contracts.ts (that would bundle schema runtime code into dist/client.js).
import {
  ACTIONS,
  GENERAL_FAILURE_CODES,
  LIMITS,
  OUTCOMES,
  PLATFORMS,
  REASONING_OFF_STATES,
  ROUTE_FAILURE_CODES,
  TURN_PHASES,
} from '../shared/constants.ts'
import type {
  ApiFailure,
  Cost,
  HistorySessionSummary,
  LineConfig,
  MemoryCard,
  MemorySnapshot,
  ModelChoice,
  ModelRef,
  DraftAheadConfig,
  PeriodStats,
  Permissions,
  PredictionFrame,
  PrivacyMode,
  Reading,
  RequestKey,
  SettingsSnapshot,
  Statistics,
  TokenUsage,
  TurnAnchor,
  TurnPhase,
} from '../shared/contracts.ts'

const GENERAL_FAILURE_SET: ReadonlySet<string> = new Set(GENERAL_FAILURE_CODES)
const ROUTE_FAILURE_SET: ReadonlySet<string> = new Set(ROUTE_FAILURE_CODES)
const REASONING_OFF_SET: ReadonlySet<string> = new Set(REASONING_OFF_STATES)
const TURN_PHASE_SET: ReadonlySet<string> = new Set(TURN_PHASES)
const PERFORMANCE_SET: ReadonlySet<string> = new Set(['fast', 'balanced', 'quality', 'custom'])
const PRIVACY_MODE_SET: ReadonlySet<string> = new Set(['strict', 'standard', 'personalized'])
const BUDGET_STATUS_SET: ReadonlySet<string> = new Set(['off', 'active', 'warning', 'paused', 'unknown'])

const HISTORY_SUMMARY_KEYS: ReadonlySet<string> = new Set(['id', 'title', 'updatedAt'])
const MEMORY_SNAPSHOT_KEYS: ReadonlySet<string> = new Set([
  'policyRev',
  'cards',
  'historySessionIds',
  'availableHistorySessions',
])

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

export function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && /^\S(?:.*\S)?$/u.test(value)
}

function isNonEmptyText(value: unknown): value is string {
  return typeof value === 'string' && /\S/.test(value)
}

function isCurrency(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Z]{3}$/.test(value)
}

function hasExactKeys(obj: Record<string, unknown>, allowed: readonly string[]): boolean {
  const keys = Object.keys(obj)
  if (keys.length !== allowed.length) return false
  for (const key of allowed) {
    if (!Object.hasOwn(obj, key)) return false
  }
  return true
}

function hasOnlyAllowedKeys(obj: Record<string, unknown>, allowed: ReadonlySet<string>): boolean {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return false
  }
  return true
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function isPositiveFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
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
    if (!isNonEmptyText(value.label)) return false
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
      return isNonEmptyText(value.text)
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
  if (
    !isPlainObject(value) ||
    !hasExactKeys(value, [
      'enabled',
      'nextMessage',
      'draftContinuation',
      'debounceMs',
      'maxCandidates',
      'route',
      'performance',
    ])
  ) {
    return false
  }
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
  if (
    !isPlainObject(value) ||
    !hasExactKeys(value, [
      'sessionContext',
      'globalPreferences',
      'projectPreferences',
      'draft',
      'historyAnalysis',
      'historyToModel',
      'feedbackLearning',
      'feedbackToModel',
    ])
  ) {
    return false
  }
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

function isPrivacyConfig(value: unknown): value is DraftAheadConfig['privacy'] {
  if (
    !isPlainObject(value) ||
    !hasExactKeys(value, ['mode', 'permissions', 'authorizedProviders', 'approvedFallbacks'])
  ) {
    return false
  }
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

function isPeriodLimit(value: unknown): boolean {
  if (!isPlainObject(value) || !hasExactKeys(value, ['requests', 'tokens', 'amount'])) {
    return false
  }
  if (value.requests !== null && !isPositiveInt(value.requests)) return false
  if (value.tokens !== null && !isPositiveInt(value.tokens)) return false
  if (value.amount !== null && !isPositiveFiniteNumber(value.amount)) return false
  return true
}

export function isBudget(value: unknown): value is NonNullable<DraftAheadConfig['local']['budget']> {
  if (!isPlainObject(value) || !hasExactKeys(value, ['currency', 'day', 'month', 'alertFraction'])) {
    return false
  }
  if (!isCurrency(value.currency)) return false
  if (!isPeriodLimit(value.day) || !isPeriodLimit(value.month)) return false
  if (
    value.alertFraction !== null &&
    (typeof value.alertFraction !== 'number' ||
      !Number.isFinite(value.alertFraction) ||
      value.alertFraction <= 0 ||
      value.alertFraction > 1)
  ) {
    return false
  }
  return true
}

function isLocalConfig(value: unknown): value is DraftAheadConfig['local'] {
  if (
    !isPlainObject(value) ||
    !hasExactKeys(value, [
      'shortcuts',
      'custom',
      'learningPaused',
      'maxGlobalRules',
      'maxProjectRules',
      'budget',
    ])
  ) {
    return false
  }
  if (
    !isPlainObject(value.shortcuts) ||
    !hasExactKeys(value.shortcuts, PLATFORMS) ||
    !isPlainObject(value.custom) ||
    !hasExactKeys(value.custom, ['inputTokens', 'outputTokens', 'temperature', 'timeoutMs']) ||
    typeof value.learningPaused !== 'boolean' ||
    !isPositiveInt(value.maxGlobalRules) ||
    !isPositiveInt(value.maxProjectRules)
  ) {
    return false
  }
  for (const platform of PLATFORMS) {
    const map = value.shortcuts[platform]
    if (!isPlainObject(map) || !hasExactKeys(map, ACTIONS)) return false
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
  if (value.budget !== null && !isBudget(value.budget)) return false
  return true
}

export function isSettingsSnapshot(value: unknown): value is SettingsSnapshot {
  if (!isPlainObject(value) || !hasExactKeys(value, ['policyRev', 'config', 'canEditLine'])) return false
  if (!isId(value.policyRev) || typeof value.canEditLine !== 'boolean' || !isPlainObject(value.config)) return false
  const config = value.config
  if (!hasExactKeys(config, ['line', 'local', 'privacy'])) return false
  return isLineConfig(config.line) && isLocalConfig(config.local) && isPrivacyConfig(config.privacy)
}

export function isMemoryCard(value: unknown): value is MemoryCard {
  if (!isPlainObject(value)) return false
  if (!isId(value.id)) return false
  if (value.scope !== 'global' && value.scope !== 'project') return false
  if (!isNonEmptyText(value.rule)) return false
  if (value.non_authorizing !== true) return false
  if (typeof value.enabled !== 'boolean') return false
  if (!isNonEmptyText(value.updatedAt)) return false

  if (value.source === 'manual') {
    return hasExactKeys(value, ['id', 'scope', 'rule', 'non_authorizing', 'enabled', 'updatedAt', 'source'])
  }
  if (value.source === 'history' || value.source === 'feedback') {
    if (
      !hasExactKeys(value, [
        'id',
        'scope',
        'rule',
        'non_authorizing',
        'enabled',
        'updatedAt',
        'source',
        'rationale',
        'evidence_count',
        'confidence',
      ])
    ) {
      return false
    }
    return (
      isNonEmptyText(value.rationale) &&
      isPositiveInt(value.evidence_count) &&
      typeof value.confidence === 'number' &&
      Number.isFinite(value.confidence) &&
      value.confidence >= 0 &&
      value.confidence <= 1
    )
  }
  return false
}

export function isHistorySessionSummary(value: unknown): value is HistorySessionSummary {
  if (!isPlainObject(value) || !hasOnlyAllowedKeys(value, HISTORY_SUMMARY_KEYS)) return false
  if (!isId(value.id)) return false
  if (Object.hasOwn(value, 'title') && !isNonEmptyText(value.title)) return false
  if (Object.hasOwn(value, 'updatedAt') && !isNonEmptyText(value.updatedAt)) return false
  return true
}

export function isMemorySnapshot(value: unknown): value is MemorySnapshot {
  if (!isPlainObject(value) || !hasOnlyAllowedKeys(value, MEMORY_SNAPSHOT_KEYS)) return false
  if (!isId(value.policyRev)) return false
  if (!Array.isArray(value.cards) || !value.cards.every(isMemoryCard)) return false
  if (
    Object.hasOwn(value, 'historySessionIds') &&
    (!Array.isArray(value.historySessionIds) || !value.historySessionIds.every(isId))
  ) {
    return false
  }
  if (
    Object.hasOwn(value, 'availableHistorySessions') &&
    (!Array.isArray(value.availableHistorySessions) ||
      !value.availableHistorySessions.every(isHistorySessionSummary))
  ) {
    return false
  }
  return true
}

export function isFeedbackResponse(value: unknown): value is { recorded: boolean } {
  return isPlainObject(value) && hasExactKeys(value, ['recorded']) && typeof value.recorded === 'boolean'
}

export function isReading(value: unknown): value is Reading {
  return value === 'unknown' || isNonNegativeInt(value)
}

export function isTokenUsage(value: unknown): value is TokenUsage {
  return (
    isPlainObject(value) &&
    hasExactKeys(value, ['inputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'outputTokens']) &&
    isReading(value.inputTokens) &&
    isReading(value.cacheReadTokens) &&
    isReading(value.cacheWriteTokens) &&
    isReading(value.outputTokens)
  )
}

export function isCost(value: unknown): value is Cost {
  if (value === 'unknown') return true
  return (
    isPlainObject(value) &&
    hasExactKeys(value, ['kind', 'currency', 'amount']) &&
    value.kind === 'estimated' &&
    isCurrency(value.currency) &&
    isPositiveFiniteNumber(value.amount)
  )
}

export function isPeriodStats(value: unknown, kind?: 'day' | 'month'): value is PeriodStats {
  if (
    !isPlainObject(value) ||
    !hasExactKeys(value, ['period', 'requests', 'usage', 'cost', 'outcomes', 'pending', 'budget'])
  ) {
    return false
  }
  const pattern =
    kind === 'day'
      ? /^\d{4}-\d{2}-\d{2}$/
      : kind === 'month'
        ? /^\d{4}-\d{2}$/
        : /^\d{4}-\d{2}(?:-\d{2})?$/
  if (typeof value.period !== 'string' || !pattern.test(value.period)) return false
  if (!isNonNegativeInt(value.requests) || !isNonNegativeInt(value.pending)) return false
  if (!isTokenUsage(value.usage) || !isCost(value.cost)) return false
  if (!isPlainObject(value.outcomes) || !hasExactKeys(value.outcomes, OUTCOMES)) return false
  for (const outcome of OUTCOMES) {
    if (!isNonNegativeInt(value.outcomes[outcome])) return false
  }
  if (typeof value.budget !== 'string' || !BUDGET_STATUS_SET.has(value.budget)) return false
  return true
}

export function isStatistics(value: unknown): value is Statistics {
  return (
    isPlainObject(value) &&
    hasExactKeys(value, ['day', 'month']) &&
    isPeriodStats(value.day, 'day') &&
    isPeriodStats(value.month, 'month')
  )
}

export function isValidDraftRev(value: unknown): value is number {
  return isNonNegativeInt(value)
}

export type PrivacyModeCheck = PrivacyMode
