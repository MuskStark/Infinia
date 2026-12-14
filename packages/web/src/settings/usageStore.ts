/*
 * Usage view helpers (card U7, specs/web/SPEC.md R93; supersedes the F4.9
 * bar-chart projections): the backend summary (GET /api/v1/usage) is
 * aggregated server-side, so this module keeps only the pure view
 * projections the Cherry-styled page needs — the overview window filter
 * (the window selector filters the per-day rows locally, the per-model rows
 * carry no date dimension), the totals/insight cells and the compact
 * number format. No local accumulation, no sample data.
 */
import type { UsageDay, UsageModelUsage, UsageSummary } from '@infinia/v2-protocol'

/** The overview window selector's options (Cherry WINDOW_KEYS). */
export type UsageWindowKey = '30d' | '90d' | '365d'

export const USAGE_WINDOWS: readonly { key: UsageWindowKey; days: number; labelKey: string }[] = [
  { key: '30d', days: 30, labelKey: 'app.settings.usage.window.30d' },
  { key: '90d', days: 90, labelKey: 'app.settings.usage.window.90d' },
  { key: '365d', days: 365, labelKey: 'app.settings.usage.window.365d' },
]

/** Local `YYYY-MM-DD` of a timestamp (the per-day rows are date-keyed). */
export function dateKeyOf(time: number): string {
  const date = new Date(time)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/**
 * The per-day rows inside the selected window ending today (inclusive).
 * Cherry queries the window server-side; our route returns the full
 * aggregation, so the filter is local.
 */
export function filterUsageDays(days: readonly UsageDay[], windowKey: UsageWindowKey, now: number): UsageDay[] {
  const window = USAGE_WINDOWS.find((candidate) => candidate.key === windowKey)
  const span = window?.days ?? 30
  const cutoff = new Date(now)
  cutoff.setDate(cutoff.getDate() - span + 1)
  const cutoffKey = dateKeyOf(cutoff.getTime())
  return days.filter((row) => row.date >= cutoffKey)
}

/** True when the summary carries no usage at all (drives the empty state). */
export function isUsageEmpty(summary: UsageSummary): boolean {
  return summary.days.length === 0 && summary.models.length === 0
}

export interface UsageTotals {
  /** input + output tokens over the window. */
  tokens: number
  /** Model requests over the window (sessions and runs, R41 2026-12-13 补). */
  requests: number
}

/** Folds the windowed per-day rows into the overview totals. */
export function usageTotals(days: readonly UsageDay[]): UsageTotals {
  return days.reduce<UsageTotals>(
    (acc, row) => ({
      tokens: acc.tokens + row.inputTokens + row.outputTokens,
      // 〔2026-12-13 补〕the day rows carry the model-request counter now.
      requests: acc.requests + row.requests,
    }),
    { tokens: 0, requests: 0 },
  )
}

/** Longest run of consecutive calendar days with at least one turn. */
export function usageLongestStreak(days: readonly UsageDay[]): number {
  const active = new Set(days.filter((row) => row.turns > 0).map((row) => row.date))
  let best = 0
  for (const date of active) {
    if (active.has(previousDayKey(date))) continue // counted in an earlier run
    let length = 1
    let cursor = date
    while (active.has(nextDayKey(cursor))) {
      cursor = nextDayKey(cursor)
      length += 1
    }
    best = Math.max(best, length)
  }
  return best
}

function shiftDayKey(key: string, offset: number): string {
  const [year, month, day] = key.split('-').map((part) => Number(part))
  const date = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1))
  date.setUTCDate(date.getUTCDate() + offset)
  const monthText = String(date.getUTCMonth() + 1).padStart(2, '0')
  const dayText = String(date.getUTCDate()).padStart(2, '0')
  return `${date.getUTCFullYear()}-${monthText}-${dayText}`
}

function previousDayKey(key: string): string {
  return shiftDayKey(key, -1)
}

function nextDayKey(key: string): string {
  return shiftDayKey(key, 1)
}

/** Compact token display (Cherry's formatCompactNumber): 1.2K / 3.4M … */
export function formatCompactTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return '0'
  if (tokens < 1000) return String(Math.round(tokens))
  return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(tokens)
}
