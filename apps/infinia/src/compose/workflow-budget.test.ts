import { describe, expect, it } from 'vitest'

import { assessBudget, SettingsService, sumUsageWindow } from '@infinia/v2-agent'
import type { BudgetUsageEvent } from '@infinia/v2-agent'
import { FakeClock, FakeStorePort } from '@infinia/v2-protocol'

import { workflowBudgetSources } from './workflow-budget.js'

/**
 * The budget gate's sources (specs/workflow R20〔2026-12-13 补〕): the
 * `budget` settings group is the policy; the window usage is summed over the
 * usage fold's timestamped per-request events — session rounds and
 * run-caused requests alike, an exact rolling window.
 */

const NOW = Date.parse('2026-12-13T13:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000

function setup(events: readonly BudgetUsageEvent[] = []) {
  const clock = new FakeClock(NOW)
  const settings = new SettingsService({ store: new FakeStorePort(), clock, system: { dataDir: '/tmp', version: 't' } })
  const calls: number[] = []
  const sources = workflowBudgetSources({
    settings,
    usage: {
      summary: async () => {
        throw new Error('summary must not be consulted any more')
      },
      recentEvents: async () => {
        calls.push(clock.now())
        return events
      },
    } as unknown as Parameters<typeof workflowBudgetSources>[0]['usage'],
    clock,
  })
  return { settings, calls, sources, clock }
}

describe('workflowBudgetSources (specs/workflow R20)', () => {
  it('defaults to an unlimited policy that nothing exhausts', async () => {
    const { sources } = setup()
    const policy = await sources.policy()
    expect(policy).toEqual({ windowMs: DAY, maxTokens: null, maxRequests: null })
    expect(assessBudget(await sources.windowUsage(NOW, DAY), policy).exhausted).toBe(false)
  })

  it('sums the events inside the exact rolling window', async () => {
    const events: BudgetUsageEvent[] = [
      { atMs: NOW - 1000, inputTokens: 600, outputTokens: 400 },
      { atMs: NOW - 5000, inputTokens: 9999, outputTokens: 0 }, // outside a 4 s window
      { atMs: NOW - 2000, inputTokens: 10, outputTokens: 1 },
    ]
    const { sources, clock } = setup(events)
    const usage = await sources.windowUsage(NOW, 4000)
    // One model request per event; the out-of-window event is excluded.
    expect(usage).toEqual({ inputTokens: 610, outputTokens: 401, requests: 2 })
    expect(assessBudget(usage, { windowMs: DAY, maxTokens: 1011, maxRequests: 2 }).limits).toEqual(['tokens', 'requests'])
    expect(clock.now()).toBe(NOW)
  })

  it('reads a patched limit on the next check', async () => {
    const { settings, sources } = setup([{ atMs: NOW, inputTokens: 300, outputTokens: 300 }])
    await settings.patch({ budget: { maxTokens: 600 } })
    const policy = await sources.policy()
    expect(policy.maxTokens).toBe(600)
    // Reached is exhausted (>=).
    expect(assessBudget(await sources.windowUsage(NOW, DAY), policy).exhausted).toBe(true)
    await settings.patch({ budget: { maxTokens: 1001 } })
    expect(assessBudget(await sources.windowUsage(NOW, DAY), await sources.policy()).exhausted).toBe(false)
  })

  it('a rejected usage read propagates (the gate treats it as exhausted)', async () => {
    const clock = new FakeClock(NOW)
    const settings = new SettingsService({ store: new FakeStorePort(), clock, system: { dataDir: '/tmp', version: 't' } })
    const sources = workflowBudgetSources({
      settings,
      usage: {
        recentEvents: async () => {
          throw new Error('usage fold unavailable')
        },
      } as unknown as Parameters<typeof workflowBudgetSources>[0]['usage'],
      clock,
    })
    await expect(sources.windowUsage(NOW, DAY)).rejects.toThrow('usage fold unavailable')
  })

  it('an unusable window length reads as the default window', async () => {
    const events: BudgetUsageEvent[] = [{ atMs: NOW - DAY - 1000, inputTokens: 5, outputTokens: 0 }]
    const { sources } = setup(events)
    // With the default 24 h window the day-old event sits outside.
    expect(await sources.windowUsage(NOW, 0)).toEqual(sumUsageWindow(events, NOW, DAY))
  })
})
