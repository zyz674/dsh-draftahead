import { z } from 'zod'
import { aggregate, budgetStatus, estimateCost, periods, readUsage } from '../core/billing.ts'
import { OUTCOMES, type LedgerEntry, type ModelRef, type DraftAheadApi, type Outcome,
  type PeriodStats, type Statistics, type TokenUsage } from '../shared/contracts.ts'
import { identifier, Refusal, reject } from './http.ts'
import { load, saveFiles, type createSettings } from './settings.ts'

export const statsSchema = z.strictObject({ op: z.enum(['read', 'clear']) })
const stamp = { requestId: identifier, at: z.iso.datetime(), day: z.iso.date(), month: z.string().regex(/^\d{4}-\d{2}$/) }
const reading = z.union([z.int().nonnegative(), z.literal('unknown')])
const ledgerSchema = z.array(z.strictObject({
  ...stamp, pending: z.boolean(), route: z.strictObject({ provider: identifier, model: identifier }),
  usage: z.strictObject({ inputTokens: reading, cacheReadTokens: reading, cacheWriteTokens: reading, outputTokens: reading }),
  cost: z.union([z.literal('unknown'), z.strictObject({
    kind: z.literal('estimated'), currency: z.string().regex(/^[A-Z]{3}$/), amount: z.number().positive(),
  })]),
}))
const displaySchema = z.strictObject({
  start: z.int().nonnegative(),
  samples: z.array(z.strictObject({ ...stamp, outcome: z.enum(OUTCOMES).nullable() })),
})
type Entry = LedgerEntry & { day: string; month: string; pending: boolean }
type Paths = NonNullable<ReturnType<typeof createSettings>['stats']>
type Calendar = ReturnType<typeof periods>
export type Settle = (usage: TokenUsage) => void

// Share only the local file queue across live mounts of a profile, never a model stream.
const queues = new Map<string, Promise<void>>()
const ledger = (paths: Paths): Promise<Entry[]> => load(paths.ledger, ledgerSchema, [])
const display = (paths: Paths) => load(paths.display, displaySchema, { start: 0, samples: [] })

export function createStats(settings: ReturnType<typeof createSettings>, pause: () => void) {
  function serial<T>(work: (paths: Paths) => Promise<T>) {
    const paths = settings.stats
    if (!paths) reject('storage_failed')
    const previous = queues.get(paths.ledger) ?? Promise.resolve()
    const result = previous.then(() => work(paths)).catch(error => {
      if (error instanceof Refusal) throw error
      reject('storage_failed')
    })
    const done = result.then(() => {}, () => {})
    queues.set(paths.ledger, done)
    void done.then(() => {
      if (queues.get(paths.ledger) === done) queues.delete(paths.ledger)
    })
    return result
  }

  function paused(entries: Entry[], current: Calendar) {
    const budget = settings.snapshot().config.local.budget
    return !!budget && (['day', 'month'] as const).some(period =>
      budgetStatus(entries.filter(e => e[period] === current[period]), budget, period) === 'paused')
  }

  async function check() {
    if (!settings.snapshot().config.local.budget) return
    await serial(async paths => {
      if (paused(await ledger(paths), periods(new Date()))) reject('budget_paused')
    })
  }

  function settle(index: number, requestId: string, usage: TokenUsage) {
    // Never bind incurred usage to the cancelled Fetch or to the lifetime of the settings UI.
    // If publication fails, the durable reservation still counts and its readings remain unknown.
    void serial(async paths => {
      const entries = await ledger(paths)
      const entry = entries[index]
      if (!entry?.pending || entry.requestId !== requestId) reject('storage_failed')
      entry.usage = usage
      entry.cost = estimateCost(usage)
      entry.pending = false
      await saveFiles([[paths.ledger, entries]])
      if (!settings.signal.aborted && paused(entries, periods(new Date()))) pause()
    }).catch(() => {})
  }

  function reserve(requestId: string, { provider, model }: ModelRef, signal: AbortSignal,
    current: () => boolean, launch: (settle: Settle) => Response) {
    return serial(async paths => {
      const entries = await ledger(paths)
      const now = new Date()
      const calendar = periods(now)
      if (paused(entries, calendar)) reject('budget_paused')
      if (entries.some(e => e.requestId === requestId)) reject('stale')
      const index = entries.length
      entries.push({ requestId, at: now.toISOString(), ...calendar, pending: true,
        route: { provider, model }, usage: readUsage(), cost: 'unknown' })
      const guard = () => {
        if (signal.aborted || !current()) reject('stale')
      }
      await saveFiles([[paths.ledger, entries]], signal, guard)
      // Cleanup of the staged file yields. A cancellation in this gap predates dispatch.
      try {
        guard()
      } catch (error) {
        entries.pop()
        await saveFiles([[paths.ledger, entries]])
        throw error
      }
      if (paused(entries, calendar)) pause()
      return launch(usage => settle(index, requestId, usage))
    })
  }

  function record(requestId: string, outcome: Outcome | null) {
    const now = new Date()
    return serial(async paths => {
      const state = await display(paths)
      const sample = state.samples.find(s => s.requestId === requestId)
      if (outcome === null) {
        if (sample) return false
        state.samples.push({ requestId, at: now.toISOString(), ...periods(now), outcome })
      } else {
        // A late outcome cannot revive a sample removed by clear or move it into another period.
        if (sample?.outcome !== null) return false
        sample.outcome = outcome
      }
      await saveFiles([[paths.display, state]])
      return true
    })
  }

  function handle({ op }: DraftAheadApi['stats']['request'], signal: AbortSignal): Promise<Statistics> {
    return serial(async paths => {
      const entries = await ledger(paths)
      // A ledger offset is unambiguous even for a clear and a new reservation in the same millisecond.
      const state = op === 'clear' ? { start: entries.length, samples: [] } : await display(paths)
      if (state.start > entries.length) reject('storage_failed')
      if (op === 'clear') await saveFiles([[paths.display, state]], signal)
      const current = periods(new Date())
      const budget = settings.snapshot().config.local.budget
      function summarize(period: keyof Calendar): PeriodStats {
        const id = current[period]
        const outcomes = { accepted_verbatim: 0, accepted_edited: 0, partial_accepted: 0, dismissed_or_ignored: 0 }
        let pending = 0
        for (const s of state.samples) {
          if (s[period] !== id) continue
          if (s.outcome === null) pending++
          else outcomes[s.outcome]++
        }
        return {
          period: id, ...aggregate(entries.filter((e, i) => i >= state.start && e[period] === id), budget?.currency),
          outcomes, pending, budget: budgetStatus(entries.filter(e => e[period] === id), budget, period),
        }
      }
      return { day: summarize('day'), month: summarize('month') }
    })
  }

  return { check, reserve, record, handle, drain: () => settings.stats && queues.get(settings.stats.ledger) }
}
