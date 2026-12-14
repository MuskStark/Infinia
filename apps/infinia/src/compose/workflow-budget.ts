import { DEFAULT_BUDGET_WINDOW_MS, sumUsageWindow } from '@infinia/v2-agent'
import type { BudgetPolicy, BudgetUsageEvent, BudgetWindowUsage, SettingsService, UsageService } from '@infinia/v2-agent'
import type { Clock } from '@infinia/v2-protocol'

/**
 * The budget gate's two sources (specs/workflow R20〔2026-12-13 补 · 代码审查〕,
 * wired for runs and message entries alike): the policy is the `budget`
 * settings group, read on every check so a change applies to the next check;
 * the window usage is summed over the usage fold's timestamped per-request
 * events (`UsageService.recentEvents`, the same fold behind
 * `GET /api/v1/usage`) — an exact rolling window over session rounds and
 * run-caused model requests alike, `sumUsageWindow` doing the sum. A failed
 * read rejects, which the gate treats as exhausted (R20, fail closed).
 */
export interface WorkflowBudgetSources {
  /** Live `BudgetPolicy` for the next check. */
  policy(): Promise<BudgetPolicy>
  /** Usage of the window `[nowMs - windowMs, nowMs]`. */
  windowUsage(nowMs: number, windowMs: number): Promise<BudgetWindowUsage>
}

export function workflowBudgetSources(options: {
  settings: SettingsService
  usage: UsageService
  clock: Clock
}): WorkflowBudgetSources {
  return {
    policy: async () => {
      const document = await options.settings.get()
      const windowMs = document.budget.windowMs
      return {
        windowMs: Number.isFinite(windowMs) && windowMs > 0 ? windowMs : DEFAULT_BUDGET_WINDOW_MS,
        maxTokens: document.budget.maxTokens,
        maxRequests: document.budget.maxRequests,
      }
    },
    windowUsage: async (nowMs, windowMs) => {
      // A window that is not a usable length falls back to the default; the
      // events reader rejects on a store failure (fail closed above).
      const length = Number.isFinite(windowMs) && windowMs > 0 ? windowMs : DEFAULT_BUDGET_WINDOW_MS
      const events: readonly BudgetUsageEvent[] = await options.usage.recentEvents()
      return sumUsageWindow(events, nowMs, length)
    },
  }
}
