import {
  costOf,
  round6,
  type CostAmount,
  type Currency,
  type ModelPricing,
  type PriceFact,
  type PriceOf,
  type UnpricedTokens,
  type UsageBreakdown,
  type UsageModelUsage,
  type UsageSummary,
} from '@infinia/v2-protocol'

import type { SessionProgress } from './fold-types.js'

/**
 * Usage costing (〔2026-12-26 补〕S-15 R52 over S-06 R29). The fold only
 * ever counts tokens and knows no price; this module lays the CURRENT
 * prices over the folded buckets at read time, so a price change re-prices
 * history and the cache version never moves.
 */

/** Re-exported so a consumer of the usage cost seam need not import the protocol separately. */
export type { PriceFact, PriceOf } from '@infinia/v2-protocol'

type Tokens = { readonly inputTokens: number; readonly outputTokens: number; readonly requests?: number }

/** Per-currency amounts plus the unpriced token count of one group of rows. */
class Tally {
  private readonly amounts = new Map<Currency, number>()
  private readonly loose: UnpricedTokens = { inputTokens: 0, outputTokens: 0, requests: 0 }

  /** Adds one model row; returns the row's own cost (absent when not priced). */
  add(tokens: Tokens, fact: PriceFact): CostAmount | undefined {
    if (fact.kind === 'zero') return undefined
    if (fact.kind === 'unpriced') {
      this.loose.inputTokens += tokens.inputTokens
      this.loose.outputTokens += tokens.outputTokens
      this.loose.requests += tokens.requests ?? 0
      return undefined
    }
    const row = costOf(tokens, fact.pricing, fact.currency)
    this.amounts.set(row.currency, (this.amounts.get(row.currency) ?? 0) + row.amount)
    return row
  }

  costs(): CostAmount[] | undefined {
    if (this.amounts.size === 0) return undefined
    return [...this.amounts.keys()].sort().map((currency) => ({ amount: round6(this.amounts.get(currency) ?? 0), currency }))
  }

  unpriced(): UnpricedTokens {
    return { ...this.loose }
  }
}

function emptyUnpriced(): UnpricedTokens {
  return { inputTokens: 0, outputTokens: 0, requests: 0 }
}

/** The day / session / window cost rows of one window, before they are laid onto a response. */
export interface CostIndex {
  byDay: ReadonlyMap<string, { costs?: CostAmount[] | undefined; unpriced: UnpricedTokens }>
  bySession: ReadonlyMap<string, { costs?: CostAmount[] | undefined; unpriced: UnpricedTokens }>
  total: { costs?: CostAmount[] | undefined; unpriced: UnpricedTokens }
}

/**
 * Folds every session log's day × model buckets inside the window
 * (`from`/`to` are inclusive UTC days, as in `summarize`) into cost rows.
 * Run logs (`r_` keys) count towards the days and the window only.
 */
export function indexCosts(
  sessions: Record<string, SessionProgress>,
  from: string | undefined,
  to: string | undefined,
  priceOf: PriceOf,
): CostIndex {
  const byDay = new Map<string, Tally>()
  const bySession = new Map<string, Tally>()
  const total = new Tally()
  const inWindow = (date: string): boolean => (from === undefined || date >= from) && (to === undefined || date <= to)
  for (const [sessionId, progress] of Object.entries(sessions)) {
    const sessionKey = sessionId.startsWith('s_') ? sessionId : null
    for (const [date, bucket] of Object.entries(progress.days)) {
      if (!inWindow(date)) continue
      const day = byDay.get(date) ?? new Tally()
      const session = sessionKey === null ? null : (bySession.get(sessionKey) ?? new Tally())
      for (const [modelId, model] of Object.entries(bucket.models)) {
        const fact = priceOf(modelId)
        day.add(model, fact)
        session?.add(model, fact)
        total.add(model, fact)
      }
      byDay.set(date, day)
      if (sessionKey !== null && session !== null) bySession.set(sessionKey, session)
    }
  }
  return {
    byDay: new Map([...byDay].map(([date, tally]) => [date, { costs: tally.costs(), unpriced: tally.unpriced() }])),
    bySession: new Map([...bySession].map(([id, tally]) => [id, { costs: tally.costs(), unpriced: tally.unpriced() }])),
    total: { costs: total.costs(), unpriced: total.unpriced() },
  }
}

/** One model row: `cost` only when the model is priced (S-15 R52, E60). */
export function costModelRow(row: UsageModelUsage, priceOf: PriceOf): UsageModelUsage {
  const cost = new Tally().add(row, priceOf(row.modelId))
  return cost === undefined ? row : { ...row, cost }
}

/** `GET /usage` with its cost rows (E60): model, day and window figures. */
export function withSummaryCosts(summary: UsageSummary, index: CostIndex, priceOf: PriceOf): UsageSummary {
  const models = summary.models.map((row) => costModelRow(row, priceOf))
  const total = index.total
  return {
    ...summary,
    models,
    days: summary.days.map((day) => {
      const entry = index.byDay.get(day.date)
      return { ...day, ...(entry?.costs === undefined ? {} : { costs: entry.costs }), unpriced: entry?.unpriced ?? emptyUnpriced() }
    }),
    ...(total.costs === undefined ? {} : { costs: total.costs }),
    unpriced: total.unpriced,
  }
}

/** `GET /usage/breakdown` with its cost rows (E60): day × model and session figures. */
export function withBreakdownCosts(breakdown: UsageBreakdown, index: CostIndex, priceOf: PriceOf): UsageBreakdown {
  return {
    modelDays: breakdown.modelDays.map((day) => ({
      date: day.date,
      models: day.models.map((row) => costModelRow(row, priceOf)),
    })),
    sessions: breakdown.sessions.map((session) => {
      const entry = index.bySession.get(session.sessionId)
      return {
        ...session,
        ...(entry?.costs === undefined ? {} : { costs: entry.costs }),
        unpriced: entry?.unpriced ?? emptyUnpriced(),
      }
    }),
  }
}
