import type { Cost, LedgerEntry, DraftAheadConfig, PeriodStats, Reading, TokenUsage } from '../shared/contracts.ts'

const fields = ['inputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'outputTokens'] as const
type Budget = DraftAheadConfig['local']['budget']
type Charges = Pick<LedgerEntry, 'usage' | 'cost'>
type Price = { verified: true; currency: string; perMillion: Record<keyof TokenUsage, number> }

export function periods(at: Date) {
  const month = String(at.getFullYear()).padStart(4, '0') + '-' + String(at.getMonth() + 1).padStart(2, '0')
  return { month, day: month + '-' + String(at.getDate()).padStart(2, '0') }
}

// The DSH adapters can synthesize zero. No field on a StreamChunk proves its provenance.
export function readUsage(snapshot?: Partial<Record<keyof TokenUsage, unknown>>): TokenUsage {
  function read(field: keyof TokenUsage): Reading {
    const n = snapshot?.[field]
    return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : 'unknown'
  }
  return {
    inputTokens: read('inputTokens'), cacheReadTokens: read('cacheReadTokens'),
    cacheWriteTokens: read('cacheWriteTokens'), outputTokens: read('outputTokens'),
  }
}

// Only a verified, route-specific Host price may be supplied. 00 §3.4 provides no such table.
export function estimateCost(usage: TokenUsage, price?: Price, currency = price?.currency): Cost {
  if (price?.verified !== true || !price.perMillion || price.currency !== currency ||
      !/^[A-Z]{3}$/.test(price.currency)) return 'unknown'
  let sum = 0
  for (const field of fields) {
    const n = usage[field]
    const rate = price.perMillion[field]
    if (n === 'unknown' || !Number.isSafeInteger(n) || n < 0 || !Number.isFinite(rate) || rate <= 0) return 'unknown'
    sum += n * rate
  }
  const amount = sum / 1_000_000
  return amount > 0 && Number.isFinite(amount) ? { kind: 'estimated', currency: price.currency, amount } : 'unknown'
}

export function aggregate(entries: readonly Charges[], currency?: string): Charges & { requests: number } {
  if (!entries.length) return { requests: 0, usage: readUsage(), cost: 'unknown' }
  const usage: TokenUsage = { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 }
  let amount: Reading = 0
  for (const entry of entries) {
    for (const field of fields) {
      const n = entry.usage[field]
      const previous = usage[field]
      usage[field] = previous !== 'unknown' && n !== 'unknown' && Number.isSafeInteger(previous + n)
        ? previous + n : 'unknown'
    }
    const { cost } = entry
    if (cost === 'unknown' || amount === 'unknown') amount = 'unknown'
    else {
      currency ??= cost.currency
      amount = cost.currency === currency && cost.amount > 0 ? amount + cost.amount : 'unknown'
    }
  }
  const cost: Cost = currency && amount !== 'unknown' && Number.isFinite(amount) && amount > 0 &&
    fields.every(k => usage[k] !== 'unknown')
    ? { kind: 'estimated', currency, amount } : 'unknown'
  return { requests: entries.length, usage, cost }
}

export function budgetStatus(entries: readonly Charges[], budget: Budget, period: 'day' | 'month'): PeriodStats['budget'] {
  if (!budget) return 'off'
  const { requests, tokens, amount } = budget[period]
  if (requests === null && tokens === null && amount === null) return 'off'
  const ratios: number[] = []
  let unknown = false
  if (requests !== null) ratios.push(entries.length / requests)
  if (tokens !== null || amount !== null) {
    // A known lower bound can prove exhaustion even when the full total cannot be displayed.
    let counted = 0
    let spent = 0
    if (amount !== null && !entries.length) unknown = true
    for (const { usage, cost } of entries) {
      if (tokens !== null) {
        for (const field of fields) {
          const n = usage[field]
          if (n === 'unknown') unknown = true
          else counted += n
        }
      }
      if (amount !== null) {
        if (cost === 'unknown' || cost.currency !== budget.currency || fields.some(k => usage[k] === 'unknown')) unknown = true
        else spent += cost.amount
      }
    }
    if (tokens !== null) ratios.push(counted / tokens)
    if (amount !== null) ratios.push(spent / amount)
  }
  const used = Math.max(...ratios)
  if (used >= 1) return 'paused'
  if (unknown) return 'unknown'
  return budget.alertFraction !== null && used >= budget.alertFraction ? 'warning' : 'active'
}
