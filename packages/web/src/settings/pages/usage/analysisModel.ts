import type { UsageModelDay } from '@infinia/v2-protocol'

/**
 * The analysis model of the usage page (specs/web R93 〔2026-12-13 修订〕):
 * the per-day × per-model rows of `GET /usage/breakdown` regrouped the way
 * the five controls ask — by model or by provider, as tokens or requests,
 * keeping the top N groups, bucketed by day / week / month / total. Pure
 * functions: the chart only renders what they return.
 */

export type GroupBy = 'model' | 'provider'
export type Metric = 'tokens' | 'requests'
export type Granularity = 'daily' | 'weekly' | 'monthly' | 'total'
export type ChartKind = 'bar' | 'line' | 'pie'

export interface AnalysisPoint {
  /** The bucket's label: a date, the Monday of a week, `YYYY-MM`, or `total`. */
  label: string
  /** The metric per kept group; a group absent from the bucket is `0`. */
  values: Record<string, number>
}

export interface AnalysisResult {
  /** The kept groups, descending by the metric over the whole window. */
  groups: string[]
  /** Ascending by time; one point when the granularity is `total`. */
  points: AnalysisPoint[]
  /** The metric per group over the whole window. */
  totals: Record<string, number>
}

export interface AnalysisQuery {
  groupBy: GroupBy
  metric: Metric
  top: number
  granularity: Granularity
  /** The provider name of a model; `undefined` leaves the model its own group. */
  providerOf?: (modelId: string) => string | undefined
}

/** The Monday (UTC calendar) of the week `date` falls in, as `YYYY-MM-DD`. */
export function weekStartOf(date: string): string {
  const day = new Date(`${date}T00:00:00Z`)
  const offset = (day.getUTCDay() + 6) % 7
  day.setUTCDate(day.getUTCDate() - offset)
  return day.toISOString().slice(0, 10)
}

/** The bucket a date belongs to. */
export function bucketLabel(date: string, granularity: Granularity): string {
  if (granularity === 'daily') return date
  if (granularity === 'weekly') return weekStartOf(date)
  if (granularity === 'monthly') return date.slice(0, 7)
  return 'total'
}

/** Series colours, assigned to the kept groups in order (up to 20). */
export const SERIES_COLORS: readonly string[] = [
  '#3b82f6',
  '#f59e0b',
  '#10b981',
  '#ef4444',
  '#8b5cf6',
  '#06b6d4',
  '#ec4899',
  '#84cc16',
  '#f97316',
  '#6366f1',
  '#14b8a6',
  '#eab308',
  '#a855f7',
  '#22c55e',
  '#e2c2ff',
  '#fb7185',
  '#0ea5e9',
  '#d946ef',
  '#a3e635',
  '#64748b',
]

export function buildAnalysis(modelDays: readonly UsageModelDay[], query: AnalysisQuery): AnalysisResult {
  const groupOf = (modelId: string): string =>
    query.groupBy === 'provider' ? (query.providerOf?.(modelId) ?? modelId) : modelId
  const amount = (row: UsageModelDay['models'][number]): number =>
    query.metric === 'tokens' ? row.inputTokens + row.outputTokens : row.requests

  // Pass 1: the whole-window total per group decides which groups survive.
  const totals = new Map<string, number>()
  for (const day of modelDays) {
    for (const row of day.models) {
      const group = groupOf(row.modelId)
      totals.set(group, (totals.get(group) ?? 0) + amount(row))
    }
  }
  const groups = [...totals.entries()]
    .filter(([, total]) => total > 0)
    .sort(([groupA, a], [groupB, b]) => b - a || groupA.localeCompare(groupB))
    .slice(0, query.top)
    .map(([group]) => group)

  // Pass 2: the kept groups per time bucket, buckets in ascending order.
  const buckets = new Map<string, Map<string, number>>()
  for (const day of modelDays) {
    const label = bucketLabel(day.date, query.granularity)
    let values = buckets.get(label)
    if (values === undefined) {
      values = new Map()
      buckets.set(label, values)
    }
    for (const row of day.models) {
      const group = groupOf(row.modelId)
      if (!groups.includes(group)) continue
      values.set(group, (values.get(group) ?? 0) + amount(row))
    }
  }
  const points = [...buckets.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([label, values]) => ({
      label,
      values: Object.fromEntries(groups.map((group) => [group, values.get(group) ?? 0])),
    }))
  return {
    groups,
    points,
    totals: Object.fromEntries(groups.map((group) => [group, totals.get(group) ?? 0])),
  }
}
