import { describe, expect, it } from 'vitest'

import {
  assessBudget,
  createBudgetCheck,
  DEFAULT_BUDGET_POLICY,
  DEFAULT_BUDGET_WINDOW_MS,
  sumUsageWindow,
  type BudgetPolicy,
  type BudgetWindowUsage,
} from './budget.js'

const usage = (overrides: Partial<BudgetWindowUsage> = {}): BudgetWindowUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  requests: 0,
  ...overrides,
})

const policy = (overrides: Partial<BudgetPolicy> = {}): BudgetPolicy => ({
  ...DEFAULT_BUDGET_POLICY,
  ...overrides,
})

describe('run budget judgement (S-10 R20〔2026-12-13 补〕)', () => {
  it('the default policy is unlimited: nothing is ever exhausted', () => {
    expect(DEFAULT_BUDGET_POLICY).toEqual({ windowMs: DEFAULT_BUDGET_WINDOW_MS, maxTokens: null, maxRequests: null })
    expect(assessBudget(usage({ inputTokens: 1e12, requests: 1e9 }), DEFAULT_BUDGET_POLICY)).toEqual({
      exhausted: false,
      limits: [],
    })
  })

  it('a token limit trips once the window sum reaches it, and names the limit', () => {
    const limited = policy({ maxTokens: 1000 })
    expect(assessBudget(usage({ inputTokens: 600, outputTokens: 399 }), limited)).toEqual({ exhausted: false, limits: [] })
    expect(assessBudget(usage({ inputTokens: 600, outputTokens: 400 }), limited)).toEqual({ exhausted: true, limits: ['tokens'] })
  })

  it('a request limit and a token limit are independent; both are reported when both trip', () => {
    const limited = policy({ maxTokens: 500, maxRequests: 10 })
    expect(assessBudget(usage({ requests: 10 }), limited)).toEqual({ exhausted: true, limits: ['requests'] })
    expect(assessBudget(usage({ inputTokens: 900, requests: 12 }), limited)).toEqual({
      exhausted: true,
      limits: ['tokens', 'requests'],
    })
    expect(assessBudget(usage({ inputTokens: 499, requests: 9 }), limited).exhausted).toBe(false)
  })

  it('a limit of zero is a closed budget; a malformed limit or window is unlimited', () => {
    expect(assessBudget(usage(), policy({ maxRequests: 0 }))).toEqual({ exhausted: true, limits: ['requests'] })
    expect(assessBudget(usage({ requests: 50 }), policy({ maxRequests: Number.NaN, maxTokens: -1 })).exhausted).toBe(false)
    expect(assessBudget(usage({ requests: 50 }), policy({ maxRequests: 1, windowMs: 0 })).exhausted).toBe(false)
  })

  it('the window sums the events inside (now - window, now] only', () => {
    const now = 1_000_000
    const events = [
      { atMs: now - 1000, inputTokens: 10, outputTokens: 5 },
      { atMs: now, inputTokens: 1, outputTokens: 1 },
      { atMs: now - 5000, inputTokens: 100 }, // just outside a 4000 ms window
      { atMs: now + 1, inputTokens: 100 }, // future: not counted
      { atMs: now - 10 }, // no token fields
    ]
    expect(sumUsageWindow(events, now, 4000)).toEqual({ inputTokens: 11, outputTokens: 6, requests: 3 })
  })

  it('createBudgetCheck resolves the WorkflowService callback and fails closed on a broken reader', async () => {
    let current = policy({ maxRequests: 2 })
    let broken = false
    const seen: number[] = []
    const check = createBudgetCheck({
      policy: () => current,
      now: () => 1_000_000,
      windowUsage: (nowMs, windowMs) => {
        if (broken) throw new Error('usage store unavailable')
        seen.push(windowMs)
        return usage({ requests: 1 })
      },
    })
    await expect(check()).resolves.toBe(true)
    current = policy({ maxRequests: 1, windowMs: 60_000 })
    await expect(check()).resolves.toBe(false)
    expect(seen).toEqual([DEFAULT_BUDGET_WINDOW_MS, 60_000])
    current = DEFAULT_BUDGET_POLICY
    broken = true
    await expect(check()).resolves.toBe(false)
  })
})
