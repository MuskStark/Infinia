/**
 * Run budget judgement (S-10 R20〔2026-12-13 补 · 代码审查〕): the pure half
 * of the workflow budget gate. `WorkflowService` takes `checkBudget:
 * () => boolean | Promise<boolean>`; the composition root builds that
 * callback from {@link createBudgetCheck} with its settings reader and its
 * usage source. No I/O lives here — the window usage arrives through the
 * injected reader. Messages are English developer text.
 */

/** One usage event inside the budget window (a finished model request). */
export interface BudgetUsageEvent {
  /** Epoch ms of the event (the request's completion). */
  atMs: number
  /** Tokens billed by the request; absent fields count as 0. */
  inputTokens?: number | undefined
  outputTokens?: number | undefined
}

/** Summed usage of one budget window. */
export interface BudgetWindowUsage {
  inputTokens: number
  outputTokens: number
  /** Model requests (turn rounds and runs alike) started in the window. */
  requests: number
}

/**
 * The budget policy: limits over a rolling window of `windowMs`, ending at
 * the moment of the check. A limit of `null` (or any value that is not a
 * finite non-negative number) is unlimited; a window that is not a finite
 * positive number makes the whole policy unlimited. Default: unlimited — a
 * single-user local application, R20's budget bites only once the user sets
 * a limit.
 */
export interface BudgetPolicy {
  windowMs: number
  /** Window sum of input + output tokens; `null` = unlimited. */
  maxTokens: number | null
  /** Window count of model requests; `null` = unlimited. */
  maxRequests: number | null
}

export const DEFAULT_BUDGET_WINDOW_MS = 24 * 60 * 60 * 1000

export const DEFAULT_BUDGET_POLICY: BudgetPolicy = {
  windowMs: DEFAULT_BUDGET_WINDOW_MS,
  maxTokens: null,
  maxRequests: null,
}

/** The limit a check tripped; both possible when both are exceeded. */
export type BudgetLimit = 'tokens' | 'requests'

export interface BudgetDecision {
  /** True when at least one configured limit is reached or passed. */
  exhausted: boolean
  /** Limits that are exceeded, in the order tokens, requests; empty when not exhausted. */
  limits: BudgetLimit[]
}

const NOT_EXHAUSTED: BudgetDecision = { exhausted: false, limits: [] }

function isLimit(value: number | null): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

/** Sums the usage events whose `atMs` lies in `(nowMs - windowMs, nowMs]`. */
export function sumUsageWindow(
  events: readonly BudgetUsageEvent[],
  nowMs: number,
  windowMs: number,
): BudgetWindowUsage {
  const usage: BudgetWindowUsage = { inputTokens: 0, outputTokens: 0, requests: 0 }
  for (const event of events) {
    if (!(event.atMs > nowMs - windowMs && event.atMs <= nowMs)) continue
    usage.inputTokens += event.inputTokens ?? 0
    usage.outputTokens += event.outputTokens ?? 0
    usage.requests += 1
  }
  return usage
}

/** R20: the window usage against the policy; "exhausted" = a limit reached (≥). */
export function assessBudget(usage: BudgetWindowUsage, policy: BudgetPolicy): BudgetDecision {
  if (!Number.isFinite(policy.windowMs) || policy.windowMs <= 0) return NOT_EXHAUSTED
  const limits: BudgetLimit[] = []
  if (isLimit(policy.maxTokens) && usage.inputTokens + usage.outputTokens >= policy.maxTokens) {
    limits.push('tokens')
  }
  if (isLimit(policy.maxRequests) && usage.requests >= policy.maxRequests) {
    limits.push('requests')
  }
  return limits.length === 0 ? NOT_EXHAUSTED : { exhausted: true, limits }
}

export interface BudgetCheckDeps {
  /** The live policy (re-read per check so a settings patch applies at once). */
  policy: () => BudgetPolicy | Promise<BudgetPolicy>
  /** Usage of the window `[nowMs - windowMs, nowMs]`, as the host records it. */
  windowUsage: (nowMs: number, windowMs: number) => Promise<BudgetWindowUsage> | BudgetWindowUsage
  /** Wall clock of the check; defaults to `Date.now` through the host's clock. */
  now: () => number
}

/**
 * Builds the `checkBudget` callback of `WorkflowService` (and of any other
 * R20 caller): resolves `true` while the budget holds, `false` once a limit
 * is exhausted. A reader that throws fails closed (`false`): an unreadable
 * usage source must not hand out an unlimited budget.
 */
export function createBudgetCheck(deps: BudgetCheckDeps): () => Promise<boolean> {
  return async (): Promise<boolean> => {
    try {
      const policy = await deps.policy()
      const windowMs = Number.isFinite(policy.windowMs) && policy.windowMs > 0 ? policy.windowMs : DEFAULT_BUDGET_WINDOW_MS
      const usage = await deps.windowUsage(deps.now(), windowMs)
      return !assessBudget(usage, policy).exhausted
    } catch {
      return false
    }
  }
}
