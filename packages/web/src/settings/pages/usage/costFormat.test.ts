/*
 * The cost formatters and window projections behind the usage page's 花费
 * card and table columns (specs/web R169 ⑥; example E293's first two
 * blocks). The exact strings (`¥5.6`, `$1.2`, `¥0.0123`) come from the
 * spec; the projections follow S-15 R52's 聚合 rule.
 */
import { describe, expect, it } from 'vitest'
import type { UsageDay } from '@infinia/v2-protocol'

import { formatCost, formatCosts, windowCosts, windowUnpricedTokens } from './costFormat.js'

describe('formatCost (R169 ⑥)', () => {
  it('never prints a positive amount as a bare zero', () => {
    expect(formatCost({ amount: 0.00001, currency: 'CNY' })).toBe('<¥0.0001')
    expect(formatCost({ amount: 0, currency: 'CNY' })).toBe('¥0')
  })

  it('shows the bare symbol with at most 4 decimals and no trailing zeros', () => {
    expect(formatCost({ amount: 5.6, currency: 'CNY' })).toBe('¥5.6')
    expect(formatCost({ amount: 1.2, currency: 'USD' })).toBe('$1.2')
    expect(formatCost({ amount: 0.0123, currency: 'CNY' })).toBe('¥0.0123')
    expect(formatCost({ amount: 5, currency: 'CNY' })).toBe('¥5')
    expect(formatCost({ amount: 0.5, currency: 'USD' })).toBe('$0.5')
  })

  it('rounds past the fourth decimal for display', () => {
    expect(formatCost({ amount: 0.012345, currency: 'CNY' })).toBe('¥0.0123')
  })
})

describe('formatCosts (R169 ⑥)', () => {
  it('joins several currencies side by side, in their given order', () => {
    expect(formatCosts([{ amount: 5, currency: 'CNY' }, { amount: 1.2, currency: 'USD' }], ' · ')).toBe('¥5 · $1.2')
  })

  it('renders nothing for absent or empty rows', () => {
    expect(formatCosts(undefined, ' · ')).toBe('')
    expect(formatCosts([], ' · ')).toBe('')
  })
})

const DAY_ONE: UsageDay = {
  date: '2026-12-25',
  inputTokens: 1_500_000,
  outputTokens: 250_000,
  turns: 3,
  requests: 4,
  costs: [{ amount: 5, currency: 'CNY' }],
  unpriced: { inputTokens: 1_000, outputTokens: 200, requests: 1 },
}
const DAY_TWO: UsageDay = {
  date: '2026-12-26',
  inputTokens: 301_000,
  outputTokens: 100_200,
  turns: 2,
  requests: 3,
  costs: [{ amount: 0.6, currency: 'CNY' }, { amount: 1.2, currency: 'USD' }],
  unpriced: { inputTokens: 500_000, outputTokens: 100_000, requests: 2 },
}

describe('windowCosts / windowUnpricedTokens (S-15 R52 聚合)', () => {
  it('sums the window days per currency, alphabetical, and the unpriced tokens', () => {
    expect(windowCosts([DAY_ONE, DAY_TWO])).toEqual([{ amount: 5.6, currency: 'CNY' }, { amount: 1.2, currency: 'USD' }])
    expect(windowUnpricedTokens([DAY_ONE, DAY_TWO])).toBe(601_200)
  })

  it('keeps float tails out of the summed rows', () => {
    const days: UsageDay[] = [DAY_ONE, DAY_ONE]
    expect(windowCosts(days)).toEqual([{ amount: 10, currency: 'CNY' }])
  })

  it('projects an empty window to nothing (R169 ⑥: no facts, no card)', () => {
    expect(windowCosts([])).toEqual([])
    expect(windowUnpricedTokens([])).toBe(0)
    const priced: UsageDay[] = [{ date: '2026-12-26', inputTokens: 3, outputTokens: 4, turns: 1, requests: 1 }]
    expect(windowCosts(priced)).toEqual([])
    expect(windowUnpricedTokens(priced)).toBe(0)
  })
})
