import { DEFAULT_NOTIFICATION_POLICY, type Event, type NotificationPolicy } from '@infinia/v2-protocol'
import type { NotificationCreateInput } from '@infinia/v2-agent'
import { describe, expect, it } from 'vitest'

import { isCenterGated } from '@infinia/v2-agent'

import { DailyUsageLedger, localDateKeyOf, wireUsageAlerts } from './notifications-policy.js'

// specs/settings R40 (card 灰色设置〔2026-12-13 补〕): the centre gate
// predicate and the daily usage reminder (one per day, threshold-crossing).

describe('isCenterGated (R40)', () => {
  it('gates the automatic kinds on their centre switches; info records always', () => {
    const off: NotificationPolicy = { ...DEFAULT_NOTIFICATION_POLICY, centerSystem: false, centerUsage: false }
    expect(isCenterGated('approval', off)).toBe(true)
    expect(isCenterGated('runFailed', off)).toBe(true)
    expect(isCenterGated('usage', off)).toBe(true)
    expect(isCenterGated('info', off)).toBe(false)
    expect(isCenterGated('approval', DEFAULT_NOTIFICATION_POLICY)).toBe(false)
  })
})

describe('DailyUsageLedger (R40)', () => {
  it('fires exactly once when the day crosses the threshold percentage', () => {
    const ledger = new DailyUsageLedger()
    const policy: NotificationPolicy = { ...DEFAULT_NOTIFICATION_POLICY, dailyBudgetTokens: 10_000, dailyThreshold: 80 }
    expect(ledger.record('2026-12-13', 5000, policy)).toBe(false)
    expect(ledger.record('2026-12-13', 2999, policy)).toBe(false)
    expect(ledger.record('2026-12-13', 1, policy)).toBe(true) // 8000 reached
    expect(ledger.record('2026-12-13', 5000, policy)).toBe(false) // already fired
    expect(ledger.currentTokens()).toBe(13_000)
  })

  it('resets on a new day and never fires without a budget', () => {
    const ledger = new DailyUsageLedger()
    const budgeted: NotificationPolicy = { ...DEFAULT_NOTIFICATION_POLICY, dailyBudgetTokens: 1000, dailyThreshold: 50 }
    expect(ledger.record('2026-12-13', 500, budgeted)).toBe(true)
    expect(ledger.record('2026-12-14', 500, budgeted)).toBe(true)
    expect(ledger.record('2026-12-14', 500, budgeted)).toBe(false)
    const noBudget: NotificationPolicy = { ...DEFAULT_NOTIFICATION_POLICY, dailyBudgetTokens: null }
    expect(ledger.record('2026-12-15', 99_999_999, noBudget)).toBe(false)
  })
})

describe('wireUsageAlerts (R40)', () => {
  function completed(seq: number, inputTokens: number, outputTokens: number): Event {
    return {
      seq,
      ts: '2026-12-13T08:00:00.000Z',
      sessionId: 's_1',
      turnId: `t_${seq}`,
      type: 'turn.completed',
      payload: { sessionId: 's_1', turnId: `t_${seq}`, usage: { inputTokens, outputTokens } },
    } as Event
  }

  it('creates one usage reminder (published on the bus) at the crossing', async () => {
    const created: NotificationCreateInput[] = []
    const published: Event[] = []
    const handlers = new Set<(event: Event) => void>()
    const bus = {
      subscribe: (handler: (event: Event) => void) => handlers.add(handler),
      publish: (event: Event) => published.push(event),
    }
    wireUsageAlerts({
      bus: bus as never,
      clock: { now: () => Date.UTC(2026, 11, 13, 9, 0, 0), setTimeout: () => ({ cancel: () => {} }), clearTimeout: () => {} },
      notifications: {
        create: async (input: NotificationCreateInput) => {
          created.push(input)
          return {
            notification: {
              id: 'n_1',
              level: 'warning',
              kind: 'usage',
              title: input.title,
              body: input.body,
              createdAt: '',
            },
            event: { seq: 1, ts: '', sessionId: '', turnId: null, type: 'notification.created', payload: {} } as Event,
          }
        },
      },
      notificationsRef: { current: { ...DEFAULT_NOTIFICATION_POLICY, dailyBudgetTokens: 1000, dailyThreshold: 50 } },
    })
    for (const handler of handlers) handler(completed(1, 300, 100))
    expect(created).toEqual([])
    for (const handler of handlers) handler(completed(2, 100, 100))
    expect(created).toHaveLength(1)
    expect(created[0]!.kind).toBe('usage')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(created).toHaveLength(1)
    expect(created[0]!.kind).toBe('usage')
    expect(created[0]!.title).toBe('Daily usage threshold reached')
    expect(published).toHaveLength(1)
    for (const handler of handlers) handler(completed(3, 500, 500))
    expect(created).toHaveLength(1)
    // Non-usage events never trip the ledger.
    for (const handler of handlers) handler({ ...completed(4, 1000, 1000), type: 'turn.failed' } as Event)
    expect(created).toHaveLength(1)
  })
})

describe('localDateKeyOf', () => {
  it('formats the local calendar day', () => {
    expect(localDateKeyOf(new Date(2026, 11, 13, 9, 30).getTime())).toBe('2026-12-13')
    expect(localDateKeyOf(new Date(2027, 0, 2, 0, 5).getTime())).toBe('2027-01-02')
  })
})
