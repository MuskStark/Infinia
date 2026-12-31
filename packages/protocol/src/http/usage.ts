import { z } from 'zod'

import { CostAmountSchema, UnpricedTokensSchema } from './provider.js'

/**
 * Usage resources (S-15 路由表「系统」`GET /api/v1/usage` 行,
 * 〔2026-12-03 补〕): the token-usage aggregation folded from the session and
 * run logs. Days are UTC calendar days keyed `YYYY-MM-DD`; `turns` counts
 * completed turns. The model attribution and the completed-turns-only
 * semantics are defined by the usage rule in `specs/http/RULES.md`.
 *
 * 〔2026-12-13 补 · specs/workflow R22〕`requests` counts the model requests
 * behind the row (session rounds plus run-caused requests), and `runs`
 * carries the window's run-attributed spend (the `run.usage` frames) so the
 * usage page can show what the workflow runs spent.
 */

/** One UTC calendar day of the summary. */
export const UsageDaySchema = z.strictObject({
  /** `YYYY-MM-DD` (UTC) of the frames folded into this row. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  /** Completed turns that ended on this day (session logs only). */
  turns: z.number().int().nonnegative(),
  /** Model requests counted into this day (session rounds + run requests). */
  requests: z.number().int().nonnegative(),
  /** S-15 R52〔2026-12-26 补〕: per-currency cost rows; absent = none priced. */
  costs: z.array(CostAmountSchema).optional(),
  /** S-15 R52: tokens of this day no price could be applied to (the HTTP layer always sets it). */
  unpriced: UnpricedTokensSchema.optional(),
})
export type UsageDay = z.infer<typeof UsageDaySchema>

/** Per-model totals over the queried window. */
export const UsageModelUsageSchema = z.strictObject({
  /** Model id; `default` buckets the logs that pin no model. */
  modelId: z.string(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  /** Model requests counted into this bucket over the window. */
  requests: z.number().int().nonnegative(),
  /** S-15 R52〔2026-12-26 补〕: present only when the model is priced. */
  cost: CostAmountSchema.optional(),
})
export type UsageModelUsage = z.infer<typeof UsageModelUsageSchema>

/** The window's run-attributed spend (the `run.usage` frames of the run logs). */
export const UsageRunTotalsSchema = z.strictObject({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  requests: z.number().int().nonnegative(),
})
export type UsageRunTotals = z.infer<typeof UsageRunTotalsSchema>

/** GET /usage — aggregated token usage over the queried window. */
export const UsageSummarySchema = z.strictObject({
  /** Ascending by `date`; empty when the window holds no usage. */
  days: z.array(UsageDaySchema),
  /** Descending by `inputTokens`; reflects the same window as `days`. */
  models: z.array(UsageModelUsageSchema),
  /** Totals of the run-attributed spend inside the window (zero-safe). */
  runs: UsageRunTotalsSchema,
  /** S-15 R52〔2026-12-26 补〕: the window's cost rows; absent = none priced. */
  costs: z.array(CostAmountSchema).optional(),
  /** S-15 R52: the window's tokens no price could be applied to (the HTTP layer always sets it). */
  unpriced: UnpricedTokensSchema.optional(),
})
export type UsageSummary = z.infer<typeof UsageSummarySchema>

/**
 * `GET /usage/breakdown` (〔2026-12-13 补〕S-15 R41b — the usage page's
 * analysis and 本地智能体观测 cards): the same window as `/usage`, split by
 * day × model and by session.
 */
export const UsageModelDaySchema = z.strictObject({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** Descending by `inputTokens`. */
  models: z.array(UsageModelUsageSchema),
})
export type UsageModelDay = z.infer<typeof UsageModelDaySchema>

/** One session's spend over the window (session logs only). */
export const UsageSessionUsageSchema = z.strictObject({
  sessionId: z.string(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  turns: z.number().int().nonnegative(),
  requests: z.number().int().nonnegative(),
  /** S-15 R52〔2026-12-26 补〕: this session's cost rows over the window. */
  costs: z.array(CostAmountSchema).optional(),
  /** S-15 R52: this session's tokens no price could be applied to (the HTTP layer always sets it). */
  unpriced: UnpricedTokensSchema.optional(),
})
export type UsageSessionUsage = z.infer<typeof UsageSessionUsageSchema>

export const UsageBreakdownSchema = z.strictObject({
  /** Ascending by `date`; only days with usage. */
  modelDays: z.array(UsageModelDaySchema),
  /** Descending by total tokens; only sessions that spent anything. */
  sessions: z.array(UsageSessionUsageSchema),
})
export type UsageBreakdown = z.output<typeof UsageBreakdownSchema>
