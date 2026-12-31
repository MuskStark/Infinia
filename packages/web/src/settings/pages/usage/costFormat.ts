/*
 * Pure cost formatting and window projections behind the usage page's 花费
 * card and table columns (specs/web R169 ⑥; the data shape is S-15 R52's
 * `CostAmount`). Currencies are never converted and never totalled across —
 * they show side by side, each with its own symbol.
 */
import { round6, type CostAmount, type UsageDay } from '@infinia/v2-protocol'


// The currency text itself comes from the app-wide formatter (i18n/costFormat.ts).
export { formatCost, formatCosts } from '../../../i18n/costFormat.js'

/**
 * The window's per-currency rows: the member days' rows summed (S-15 R52
 * 聚合 — rows are already `round₆`, the sum is rounded once more), at most
 * one row per currency in alphabetical order like the server's.
 */
export function windowCosts(days: readonly UsageDay[]): CostAmount[] {
  const totals = new Map<CostAmount['currency'], number>()
  for (const day of days) {
    for (const row of day.costs ?? []) {
      totals.set(row.currency, (totals.get(row.currency) ?? 0) + row.amount)
    }
  }
  return [...totals]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([currency, amount]) => ({ currency, amount: round6(amount) }))
}

/** The window's unpriced input + output tokens (R169 ⑥'s render condition and N). */
export function windowUnpricedTokens(days: readonly UsageDay[]): number {
  let tokens = 0
  for (const day of days) tokens += (day.unpriced?.inputTokens ?? 0) + (day.unpriced?.outputTokens ?? 0)
  return tokens
}
