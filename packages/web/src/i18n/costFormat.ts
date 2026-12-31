/*
 * The one currency formatter behind every cost readout (specs/web R169 ⑥⑦
 * "one rule"): the symbol comes from Intl, never from copy; at most 4
 * decimals with trailing zeros stripped (`5` → ¥5, `0.0030` → ¥0.003).
 * A positive amount below the 4th decimal renders as `<¥0.0001` rather
 * than a `¥0` that would read as "free" — only a true zero prints as 0.
 */
import type { CostAmount } from '@infinia/v2-protocol'

export type CostCurrency = CostAmount['currency']

// `narrowSymbol` keeps both currencies to their bare symbol; the symbol
// order and spelling are the same across runtime locales for USD/CNY.
function formatterOf(currency: CostCurrency, language: string): Intl.NumberFormat {
  return new Intl.NumberFormat(language, {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  })
}

/** One amount as text: `<` + the smallest printable figure when it would round to a bare 0. */
export function formatCost(cost: CostAmount, language?: string | undefined): string {
  const formatter = formatterOf(cost.currency, language ?? 'zh-CN')
  const text = formatter.format(cost.amount)
  if (cost.amount > 0 && text === formatter.format(0)) return `<${formatter.format(0.0001)}`
  return text
}

/** Several currencies side by side (`¥5 · $1.2`); nothing for no rows. */
export function formatCosts(rows: readonly CostAmount[] | undefined, sep: string, language?: string | undefined): string {
  if (!rows || rows.length === 0) return ''
  return rows.map((row) => formatCost(row, language)).join(sep)
}
