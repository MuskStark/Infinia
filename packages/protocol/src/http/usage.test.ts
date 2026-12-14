import { describe, expect, it } from 'vitest'

import { UsageDaySchema, UsageModelUsageSchema, UsageSummarySchema } from './usage.js'

/**
 * Usage resources (S-15 路由表「系统」GET /api/v1/usage, RULES.md R41):
 * 〔2026-12-13 补〕the rows carry the model-request counter (`requests`) and
 * the summary names the run-attributed spend (`runs`) — the budget window and
 * the usage page read both.
 */

const DAY = { date: '2026-12-13', inputTokens: 130, outputTokens: 26, turns: 2, requests: 5 }

describe('UsageDaySchema', () => {
  it('keeps the day fields and adds the request counter', () => {
    expect(UsageDaySchema.parse(DAY)).toEqual(DAY)
  })

  it('keeps rejecting a malformed date and a negative counter', () => {
    expect(UsageDaySchema.safeParse({ ...DAY, date: '2026/12/13' }).success).toBe(false)
    expect(UsageDaySchema.safeParse({ ...DAY, requests: -1 }).success).toBe(false)
  })
})

describe('UsageModelUsageSchema', () => {
  it('carries the per-model request counter', () => {
    expect(UsageModelUsageSchema.parse({ modelId: 'm-alpha', inputTokens: 10, outputTokens: 1, requests: 3 })).toEqual({
      modelId: 'm-alpha',
      inputTokens: 10,
      outputTokens: 1,
      requests: 3,
    })
  })
})

describe('UsageSummarySchema', () => {
  it('carries the run-attributed totals of the window', () => {
    const summary = {
      days: [DAY],
      models: [{ modelId: 'm-alpha', inputTokens: 10, outputTokens: 1, requests: 3 }],
      runs: { inputTokens: 500, outputTokens: 90, requests: 4 },
    }
    expect(UsageSummarySchema.parse(summary)).toEqual(summary)
  })

  it('keeps the empty summary (no run spend) valid', () => {
    expect(UsageSummarySchema.parse({ days: [], models: [], runs: { inputTokens: 0, outputTokens: 0, requests: 0 } })).toEqual({
      days: [],
      models: [],
      runs: { inputTokens: 0, outputTokens: 0, requests: 0 },
    })
  })

  it('rejects a negative runs total', () => {
    expect(
      UsageSummarySchema.safeParse({ days: [], models: [], runs: { inputTokens: -1, outputTokens: 0, requests: 0 } })
        .success,
    ).toBe(false)
  })
})
