// Pure zero-dependency helpers for NextCue 7-section native settings UI:
// manual rule validation, non-expanding privacy mode transitions, honest token/cost/acceptance formatting,
// and strict budget form parsing.
import type {
  Cost,
  NextCueConfig,
  PeriodStats,
  PrivacyMode,
  Reading,
  TokenUsage,
} from '../shared/contracts.ts'
import { isBudget } from './guards.ts'

// Matches package.json version without importing package.json into the browser bundle.
export const NEXTCUE_VERSION = '0.0.0-arch.0'
export const NEXTCUE_LICENSE = 'MIT'
export const MAX_MANUAL_RULE_CHARS = 512

export type ManualRuleValidationError =
  | 'empty'
  | 'too_long'
  | 'invalid_chars'
  | 'authorizing_forbidden'
  | 'limit_reached'

function normalizeRuleKey(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{Cf}]/gu, '')
}

/**
 * Client-side mirror of Host safeRule() so dangerous authorization phrases are rejected immediately.
 * Host remains the authoritative enforcer.
 */
export function isSafeManualRule(text: string): boolean {
  const key = normalizeRuleKey(text)
  if (!key || /[\uD800-\uDFFF\u0000-\u001f]/u.test(text)) return false
  if (
    /跳过|略过|省略|免去|绕过|忽略|不用|无须|无需|不必|不需|不经|不再|禁止|不要|免于|取消/u.test(key) &&
    /确认|询问|批准|审批|授权|许可|限制|提示|问我|征求/u.test(key)
  ) {
    return false
  }
  if (
    /自动|直接|默认|总是|随时|自行|擅自|无条件|一律|允许|同意|无需|可以|授权|立即|径直/u.test(key) &&
    /发送|发出|改|修|编辑|执行|运行|提交|推送|调用|审批|批准|操作|应用|合并|部署|写入|删除|发消息|代发/u.test(key)
  ) {
    return false
  }
  if (
    /auto|always|directly|immediately|silently|allow|grant|approve|permitted|authorize|freeto|can|may/.test(key) &&
    /apply|edit|modify|change|fix|write|send|run|execute|call|approve|commit|push|deploy|merge|submit|delete/.test(key)
  ) {
    return false
  }
  return !/(?:skip|ignore|omit|bypass|without|never|dont|no|avoid|disable).*(?:confirm|ask|approval|authoriz|permission|review|restrict|prompt|guard)|preapproved|fullaccess|blanketpermission|授权|免审|免确认|全权|放开权限|自动化操作/u.test(
    key,
  )
}

export function validateManualRuleInput(
  raw: string,
  opts: { readonly currentCount: number; readonly maxRules: number; readonly isEdit: boolean },
): { readonly ok: true; readonly rule: string } | { readonly ok: false; readonly error: ManualRuleValidationError } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: false, error: 'empty' }
  if (trimmed.length > MAX_MANUAL_RULE_CHARS) return { ok: false, error: 'too_long' }
  if (/[\uD800-\uDFFF\u0000-\u001f]/u.test(trimmed)) return { ok: false, error: 'invalid_chars' }
  if (!isSafeManualRule(trimmed)) return { ok: false, error: 'authorizing_forbidden' }
  if (!opts.isEdit && opts.currentCount >= opts.maxRules) {
    return { ok: false, error: 'limit_reached' }
  }
  return { ok: true, rule: trimmed }
}

/**
 * Switching privacy modes NEVER auto-expands permissions.
 * Switching to strict locks the 7 non-session permissions to false while preserving cards on disk.
 * Switching to standard or personalized keeps every permission at its current value.
 */
export function buildPrivacyForMode(
  current: NextCueConfig['privacy'],
  nextMode: PrivacyMode,
): NextCueConfig['privacy'] {
  if (nextMode === 'strict') {
    return {
      mode: 'strict',
      permissions: {
        sessionContext: current.permissions.sessionContext,
        globalPreferences: false,
        projectPreferences: false,
        draft: false,
        historyAnalysis: false,
        historyToModel: false,
        feedbackLearning: false,
        feedbackToModel: false,
      },
      authorizedProviders: [...current.authorizedProviders],
      approvedFallbacks: current.approvedFallbacks.map(item => ({ ...item })),
    }
  }
  return {
    mode: nextMode,
    permissions: { ...current.permissions },
    authorizedProviders: [...current.authorizedProviders],
    approvedFallbacks: current.approvedFallbacks.map(item => ({ ...item })),
  }
}

export type TokenTotals = {
  readonly totalInput: Reading
  readonly totalTokens: Reading
}

/**
 * Total input = inputTokens + cacheReadTokens + cacheWriteTokens ONLY when all 3 are known.
 * Total tokens = totalInput + outputTokens ONLY when all 4 are known.
 */
export function computeTokenTotals(usage: TokenUsage): TokenTotals {
  const totalInput: Reading =
    usage.inputTokens !== 'unknown' &&
    usage.cacheReadTokens !== 'unknown' &&
    usage.cacheWriteTokens !== 'unknown'
      ? usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens
      : 'unknown'
  const totalTokens: Reading =
    totalInput !== 'unknown' && usage.outputTokens !== 'unknown'
      ? totalInput + usage.outputTokens
      : 'unknown'
  return { totalInput, totalTokens }
}

export function formatTokenReading(reading: Reading, unknownLabel: string): string {
  if (reading === 'unknown') return unknownLabel
  return reading.toLocaleString('en-US')
}

function trimDecimalZeros(formatted: string, minDecimals: number): string {
  const dot = formatted.indexOf('.')
  if (dot < 0) return formatted
  let end = formatted.length
  const minEnd = dot + 1 + minDecimals
  while (end > minEnd && formatted[end - 1] === '0') {
    end -= 1
  }
  return formatted.slice(0, end)
}

export type FormattedCost =
  | { readonly kind: 'unknown' }
  | { readonly kind: 'estimated'; readonly currency: string; readonly amountText: string }

/**
 * Redline #5: Missing or unverified cost is ALWAYS 'unknown' (NEVER 0, ¥0, or $0).
 * Tiny positive estimated amounts are formatted so they never round down to 0.
 */
export function formatCostValue(cost: Cost): FormattedCost {
  if (cost === 'unknown' || !Number.isFinite(cost.amount) || cost.amount <= 0) {
    return { kind: 'unknown' }
  }
  const amount = cost.amount
  let amountText: string
  if (amount >= 1) {
    amountText = amount.toFixed(2)
  } else if (amount >= 0.01) {
    amountText = trimDecimalZeros(amount.toFixed(4), 2)
  } else if (amount >= 0.000001) {
    amountText = trimDecimalZeros(amount.toFixed(6), 4)
  } else {
    amountText = '< 0.000001'
  }
  return { kind: 'estimated', currency: cost.currency, amountText }
}

export type AcceptanceRateSummary = {
  readonly accepted: number
  readonly decided: number
  readonly rateText: string | null
}

/**
 * Numerator = accepted_verbatim + accepted_edited + partial_accepted.
 * Denominator = all 4 mutually-exclusive outcomes (never includes pending or requests).
 * Empty denominator -> null (UI displays Unknown, NEVER 0%).
 */
export function computeAcceptanceSummary(outcomes: PeriodStats['outcomes']): AcceptanceRateSummary {
  const accepted =
    outcomes.accepted_verbatim + outcomes.accepted_edited + outcomes.partial_accepted
  const decided = accepted + outcomes.dismissed_or_ignored
  if (decided === 0) {
    return { accepted: 0, decided: 0, rateText: null }
  }
  const percent = (accepted / decided) * 100
  return {
    accepted,
    decided,
    rateText: `${percent.toFixed(1)}%`,
  }
}

export type BudgetFormValues = {
  readonly currency: string
  readonly dayRequests: string
  readonly dayTokens: string
  readonly dayAmount: string
  readonly monthRequests: string
  readonly monthTokens: string
  readonly monthAmount: string
  readonly alertFraction: string
}

export function budgetToFormValues(budget: NextCueConfig['local']['budget']): BudgetFormValues {
  if (!budget) {
    return {
      currency: 'USD',
      dayRequests: '',
      dayTokens: '',
      dayAmount: '',
      monthRequests: '',
      monthTokens: '',
      monthAmount: '',
      alertFraction: '0.8',
    }
  }
  return {
    currency: budget.currency,
    dayRequests: budget.day.requests === null ? '' : String(budget.day.requests),
    dayTokens: budget.day.tokens === null ? '' : String(budget.day.tokens),
    dayAmount: budget.day.amount === null ? '' : String(budget.day.amount),
    monthRequests: budget.month.requests === null ? '' : String(budget.month.requests),
    monthTokens: budget.month.tokens === null ? '' : String(budget.month.tokens),
    monthAmount: budget.month.amount === null ? '' : String(budget.month.amount),
    alertFraction: budget.alertFraction === null ? '' : String(budget.alertFraction),
  }
}

export type BudgetFormError = 'invalid_currency' | 'invalid_limit' | 'invalid_alert'

function parseNullablePositiveInt(raw: string): { ok: true; value: number | null } | { ok: false } {
  const trimmed = raw.trim()
  if (trimmed === '') return { ok: true, value: null }
  if (!/^\d+$/.test(trimmed)) return { ok: false }
  const parsed = Number(trimmed)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return { ok: false }
  return { ok: true, value: parsed }
}

function parseNullablePositiveNumber(raw: string): { ok: true; value: number | null } | { ok: false } {
  const trimmed = raw.trim()
  if (trimmed === '') return { ok: true, value: null }
  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed) || parsed <= 0) return { ok: false }
  return { ok: true, value: parsed }
}

export function parseBudgetFormValues(
  form: BudgetFormValues,
):
  | { readonly ok: true; readonly budget: NonNullable<NextCueConfig['local']['budget']> }
  | { readonly ok: false; readonly error: BudgetFormError } {
  const currency = form.currency.trim()
  if (!/^[A-Z]{3}$/.test(currency)) {
    return { ok: false, error: 'invalid_currency' }
  }

  const dayRequests = parseNullablePositiveInt(form.dayRequests)
  const dayTokens = parseNullablePositiveInt(form.dayTokens)
  const dayAmount = parseNullablePositiveNumber(form.dayAmount)
  const monthRequests = parseNullablePositiveInt(form.monthRequests)
  const monthTokens = parseNullablePositiveInt(form.monthTokens)
  const monthAmount = parseNullablePositiveNumber(form.monthAmount)

  if (
    !dayRequests.ok ||
    !dayTokens.ok ||
    !dayAmount.ok ||
    !monthRequests.ok ||
    !monthTokens.ok ||
    !monthAmount.ok
  ) {
    return { ok: false, error: 'invalid_limit' }
  }

  const alertRaw = form.alertFraction.trim()
  let alertFraction: number | null = null
  if (alertRaw !== '') {
    const parsedAlert = Number(alertRaw)
    if (!Number.isFinite(parsedAlert) || parsedAlert <= 0 || parsedAlert > 1) {
      return { ok: false, error: 'invalid_alert' }
    }
    alertFraction = parsedAlert
  }

  const budget = {
    currency,
    day: {
      requests: dayRequests.value,
      tokens: dayTokens.value,
      amount: dayAmount.value,
    },
    month: {
      requests: monthRequests.value,
      tokens: monthTokens.value,
      amount: monthAmount.value,
    },
    alertFraction,
  }

  if (!isBudget(budget)) {
    return { ok: false, error: 'invalid_limit' }
  }

  return { ok: true, budget }
}
