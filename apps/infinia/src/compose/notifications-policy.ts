import { isCenterGated } from '@infinia/v2-agent'
import type { NotificationService } from '@infinia/v2-agent'
import type { Clock, Event, NotificationPolicy } from '@infinia/v2-protocol'
import type { InMemoryEventBus } from '@infinia/v2-server'

/**
 * The notification-policy execution face of the composition root
 * (specs/settings R40, card 灰色设置〔2026-12-13 补〕): the notifications page's
 * centre gates apply where the automatic producers run —
 *
 * - isCenterGated is the pure predicate the producers consult: an approval
 *   or run-failure notification is dropped while `centerSystem` is off, a
 *   usage reminder while `centerUsage` is off. Dropping means the producer
 *   never calls `create`, so no store row and no `notification.created`
 *   frame is produced (the gates live at the producers, not the service —
 *   a wrapped service could not stop the frame the wrapper publishes).
 * - wireUsageAlerts folds each `turn.completed` usage into an in-memory
 *   daily total and produces ONE `usage` reminder per day when the day's
 *   tokens cross `dailyThreshold`% of `dailyBudgetTokens` (no budget = no
 *   reminders). The accounting resets on restart by design (the page says
 *   so); a production failure never breaks the turn pipeline.
 */

export interface UsageAlertsDeps {
  bus: InMemoryEventBus
  clock: Clock
  /** The notification service the reminder records through. */
  notifications: Pick<NotificationService, 'create'>
  notificationsRef: { current: NotificationPolicy }
}

const USAGE_TITLE = 'Daily usage threshold reached'

/** One day's accounting: `YYYY-MM-DD` → tokens so far + notified state. */
export class DailyUsageLedger {
  private day = ''
  private tokens = 0
  private notified = false

  /**
   * Folds one completed turn's usage in and answers whether THIS call
   * crossed the policy's threshold (only one call per day ever answers
   * true — the reminder fires once). The threshold of a budget crossed in
   * one turn still fires exactly once.
   */
  record(dateKey: string, tokens: number, policy: NotificationPolicy): boolean {
    if (dateKey !== this.day) {
      this.day = dateKey
      this.tokens = 0
      this.notified = false
    }
    this.tokens += tokens
    if (this.notified || policy.dailyBudgetTokens === null) return false
    const threshold = (policy.dailyBudgetTokens * policy.dailyThreshold) / 100
    if (this.tokens >= threshold) {
      this.notified = true
      return true
    }
    return false
  }

  /** Test/state readback: the tokens accumulated for the current day. */
  currentTokens(): number {
    return this.tokens
  }
}

export function localDateKeyOf(epochMs: number): string {
  const date = new Date(epochMs)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/** Wires the daily usage reminder onto the bus's turn completions. */
export function wireUsageAlerts(deps: UsageAlertsDeps): void {
  const ledger = new DailyUsageLedger()
  deps.bus.subscribe((event: Event) => {
    if (event.type !== 'turn.completed') return
    const usage = event.payload.usage
    const tokens = usage.inputTokens + usage.outputTokens
    let shouldNotify = false
    try {
      shouldNotify = ledger.record(localDateKeyOf(deps.clock.now()), tokens, deps.notificationsRef.current)
    } catch {
      return
    }
    if (!shouldNotify) return
    const body = `${ledger.currentTokens()} of ${deps.notificationsRef.current.dailyBudgetTokens ?? 0} daily tokens used`
    void deps.notifications
      .create({ level: 'warning', kind: 'usage', title: USAGE_TITLE, body })
      .then((created) => {
        // Same frame path as the other producers: the bell prepends the live
        // event; the row itself lives in the store.
        deps.bus.publish(created.event)
      })
      .catch(() => {})
  })
}
