import { UsageBreakdownSchema, UsageSummarySchema, type UsageBreakdown, type UsageSummary } from '@infinia/v2-protocol'

import { emptyRunSpend, type DayBucket, type RunSpend, type SessionProgress } from './fold-types.js'

/** Projects the cached buckets onto the queried window (days asc, models desc). */
export function summarize(sessions: Record<string, SessionProgress>, from: string | undefined, to: string | undefined): UsageSummary {
  const days = new Map<string, DayBucket>()
  for (const progress of Object.values(sessions)) {
    for (const [date, bucket] of Object.entries(progress.days)) {
      if (from !== undefined && date < from) continue
      if (to !== undefined && date > to) continue
      const merged = days.get(date) ?? {
        inputTokens: 0,
        outputTokens: 0,
        turns: 0,
        requests: 0,
        models: {},
        runs: emptyRunSpend(),
      }
      merged.inputTokens += bucket.inputTokens
      merged.outputTokens += bucket.outputTokens
      merged.turns += bucket.turns
      merged.requests += bucket.requests
      merged.runs.inputTokens += bucket.runs.inputTokens
      merged.runs.outputTokens += bucket.runs.outputTokens
      merged.runs.requests += bucket.runs.requests
      for (const [modelId, modelBucket] of Object.entries(bucket.models)) {
        const model = merged.models[modelId] ?? { inputTokens: 0, outputTokens: 0, requests: 0 }
        model.inputTokens += modelBucket.inputTokens
        model.outputTokens += modelBucket.outputTokens
        model.requests += modelBucket.requests
        merged.models[modelId] = model
      }
      days.set(date, merged)
    }
  }
  const modelTotals = new Map<string, { inputTokens: number; outputTokens: number; requests: number }>()
  const runs: RunSpend = emptyRunSpend()
  const dayItems = [...days.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, bucket]) => {
      for (const [modelId, modelBucket] of Object.entries(bucket.models)) {
        const total = modelTotals.get(modelId) ?? { inputTokens: 0, outputTokens: 0, requests: 0 }
        total.inputTokens += modelBucket.inputTokens
        total.outputTokens += modelBucket.outputTokens
        total.requests += modelBucket.requests
        modelTotals.set(modelId, total)
      }
      runs.inputTokens += bucket.runs.inputTokens
      runs.outputTokens += bucket.runs.outputTokens
      runs.requests += bucket.runs.requests
      return {
        date,
        inputTokens: bucket.inputTokens,
        outputTokens: bucket.outputTokens,
        turns: bucket.turns,
        requests: bucket.requests,
      }
    })
  const modelItems = [...modelTotals.entries()]
    .sort(([idA, a], [idB, b]) => (b.inputTokens - a.inputTokens !== 0 ? b.inputTokens - a.inputTokens : idA.localeCompare(idB)))
    .map(([modelId, totals]) => ({ modelId, inputTokens: totals.inputTokens, outputTokens: totals.outputTokens, requests: totals.requests }))
  return UsageSummarySchema.parse({ days: dayItems, models: modelItems, runs })
}

/**
 * The same buckets, split two more ways (S-15 R41b): every day with its
 * per-model rows, and every session's own totals. Run logs (`r_` keys)
 * contribute to the days but have no session row.
 */
export function summarizeBreakdown(
  sessions: Record<string, SessionProgress>,
  from: string | undefined,
  to: string | undefined,
): UsageBreakdown {
  const days = new Map<string, Map<string, { inputTokens: number; outputTokens: number; requests: number }>>()
  const sessionRows: UsageBreakdown['sessions'] = []
  for (const [sessionId, progress] of Object.entries(sessions)) {
    if (!sessionId.startsWith('s_')) continue
    const row = { sessionId, inputTokens: 0, outputTokens: 0, turns: 0, requests: 0 }
    for (const [date, bucket] of Object.entries(progress.days)) {
      if (from !== undefined && date < from) continue
      if (to !== undefined && date > to) continue
      row.inputTokens += bucket.inputTokens
      row.outputTokens += bucket.outputTokens
      row.turns += bucket.turns
      row.requests += bucket.requests
      let models = days.get(date)
      if (models === undefined) {
        models = new Map()
        days.set(date, models)
      }
      for (const [modelId, model] of Object.entries(bucket.models)) {
        const total = models.get(modelId) ?? { inputTokens: 0, outputTokens: 0, requests: 0 }
        total.inputTokens += model.inputTokens
        total.outputTokens += model.outputTokens
        total.requests += model.requests
        models.set(modelId, total)
      }
    }
    sessionRows.push(row)
  }
  const modelDays = [...days.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, models]) => ({
      date,
      models: [...models.entries()]
        .sort(([idA, a], [idB, b]) => (b.inputTokens - a.inputTokens !== 0 ? b.inputTokens - a.inputTokens : idA.localeCompare(idB)))
        .map(([modelId, totals]) => ({ modelId, ...totals })),
    }))
  const sessionsSorted = sessionRows
    .filter((row) => row.inputTokens + row.outputTokens > 0)
    .sort((a, b) => b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens) || a.sessionId.localeCompare(b.sessionId))
  return UsageBreakdownSchema.parse({ modelDays, sessions: sessionsSorted })
}
