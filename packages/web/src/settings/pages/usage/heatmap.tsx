// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: simplified from the upstream
// UsageHeatmap — no skeleton/entry-animation paths, tooltips are title
// attributes, buckets come from the usage summary instead of the ai-usage
// records API.
/*
 * The 每日活动 heatmap (card U7, specs/web/SPEC.md R93): a year of 12px day
 * cells in week columns with month labels, quantile intensity and a
 * Token/成本 metric toggle (成本 has no data here and renders the empty
 * shade — honest). Scrolled to today on mount, like upstream.
 */
import type { ReactNode } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { formatCompactTokens } from '../../usageStore.js'
import { UsagePanelTitle } from './primitives.js'

export interface UsageHeatBucket {
  /** `YYYY-MM-DD` (local). */
  date: string
  /** input + output tokens that day. */
  tokens: number
  /** completed turns that day. */
  requests: number
}

const CELL_SIZE = 12
const CELL_GAP = 3
const MIN_HEATMAP_DAYS = 365

function toDayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function startOfDay(date: Date): Date {
  const copy = new Date(date)
  copy.setHours(0, 0, 0, 0)
  return copy
}

function startOfWeek(date: Date): Date {
  const copy = startOfDay(date)
  copy.setDate(copy.getDate() - ((copy.getDay() + 6) % 7)) // weeks start Monday
  return copy
}

/** Every cell of the grid: the window's days padded to whole weeks. */
function buildHeatmapDays(buckets: readonly UsageHeatBucket[]): { key: string; active: boolean }[] {
  const today = startOfDay(new Date())
  const rangeFirst = buckets.length > 0 ? startOfDay(new Date(buckets[0]!.date + 'T00:00:00')) : today
  const minimumFirst = new Date(today)
  minimumFirst.setDate(minimumFirst.getDate() - MIN_HEATMAP_DAYS + 1)
  const first = rangeFirst.getTime() < minimumFirst.getTime() ? rangeFirst : minimumFirst
  const firstWeek = startOfWeek(first)
  const lastWeek = startOfWeek(today)
  lastWeek.setDate(lastWeek.getDate() + 6)

  const days: { key: string; active: boolean }[] = []
  const cursor = new Date(firstWeek)
  while (cursor.getTime() <= lastWeek.getTime()) {
    days.push({ key: toDayKey(cursor), active: cursor.getTime() >= first.getTime() && cursor.getTime() <= today.getTime() })
    cursor.setDate(cursor.getDate() + 1)
  }
  return days
}

function quantile(sorted: readonly number[], ratio: number): number {
  if (sorted.length === 0) return 0
  const index = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * ratio))
  return sorted[index] ?? 0
}

function intensityOf(value: number, thresholds: readonly [number, number, number]): 0 | 1 | 2 | 3 | 4 {
  if (value <= 0) return 0
  if (value <= thresholds[0]) return 1
  if (value <= thresholds[1]) return 2
  if (value <= thresholds[2]) return 3
  return 4
}

const INTENSITY_CLASS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'bg-[color:var(--bg-muted)]',
  1: 'bg-[color:var(--accent-soft)]',
  2: 'bg-[color:var(--accent-line)]',
  3: 'bg-[color:var(--accent)]',
  4: 'bg-[color:var(--accent)]',
}

export function UsageHeatmap({ buckets }: { buckets: readonly UsageHeatBucket[] }): ReactNode {
  const { t } = useTranslation()
  const [metric, setMetric] = useState<'tokens' | 'cost'>('tokens')
  const scrollRef = useRef<HTMLDivElement>(null)

  const days = useMemo(() => buildHeatmapDays(buckets), [buckets])
  const weeks = useMemo(
    () => Array.from({ length: Math.ceil(days.length / 7) }, (_, index) => days.slice(index * 7, index * 7 + 7)),
    [days],
  )
  const bucketMap = useMemo(() => new Map(buckets.map((bucket) => [bucket.date, bucket])), [buckets])
  const thresholds = useMemo(() => {
    const values = buckets
      .map((bucket) => (metric === 'cost' ? 0 : bucket.tokens))
      .filter((value) => value > 0)
      .sort((a, b) => a - b)
    return [quantile(values, 0.25), quantile(values, 0.5), quantile(values, 0.75)] as [number, number, number]
  }, [buckets, metric])

  useEffect(() => {
    const element = scrollRef.current
    if (element !== null) element.scrollLeft = element.scrollWidth
  }, [days])

  const monthLabels = useMemo(() => {
    const formatter = new Intl.DateTimeFormat(undefined, { month: 'short' })
    let previousVisible = -Infinity
    return weeks.map((week, weekIndex) => {
      const day = week[0]
      const previous = weekIndex > 0 ? weeks[weekIndex - 1]?.[0] : undefined
      const monthOf = (key: string | undefined): number => Number((key ?? '').slice(5, 7))
      const label = previous === undefined || monthOf(previous.key) !== monthOf(day?.key) ? formatter.format(new Date(day?.key ?? '')) : ''
      if (!label || weekIndex - previousVisible < 3) return ''
      previousVisible = weekIndex
      return label
    })
  }, [weeks])

  return (
    <div className="min-w-0 p-3" data-part="usage-heatmap" data-testid="usage-heatmap">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <UsagePanelTitle>{t('app.settings.usage.heatmap.title')}</UsagePanelTitle>
        <div role="group" aria-label={t('app.settings.usage.explore.metric')} className="flex shrink-0 items-center gap-3">
          {(['tokens', 'cost'] as const).map((candidate) => {
            const active = metric === candidate
            return (
              <button
                key={candidate}
                type="button"
                aria-pressed={active}
                data-testid={`usage-heatmap-metric-${candidate}`}
                onClick={() => setMetric(candidate)}
                className={`cursor-pointer bg-transparent px-1 text-[length:var(--fs-14)] transition-colors focus-visible:shadow-[var(--focus)] focus-visible:outline-none ${
                  active ? 'font-medium text-[color:var(--text)]' : 'text-[color:var(--text-3)] hover:text-[color:var(--text-2)]'
                }`}
              >
                {t(candidate === 'tokens' ? 'app.settings.usage.metric.tokens' : 'app.settings.usage.metric.cost')}
              </button>
            )
          })}
        </div>
      </div>

      <div ref={scrollRef} className="mt-2 min-w-0 max-w-full overflow-x-auto">
        <div className="flex w-max min-w-full justify-end" style={{ gap: CELL_GAP }}>
          {weeks.map((week, weekIndex) => (
            <div
              key={week[0]?.key ?? weekIndex}
              className="flex shrink-0 flex-col"
              style={{ width: CELL_SIZE, gap: CELL_GAP }}
            >
              <div
                className={`h-4 overflow-visible text-[10px] leading-4 whitespace-nowrap text-[color:var(--text-3)] ${
                  weekIndex === weeks.length - 1 ? 'text-right' : ''
                }`}
              >
                {monthLabels[weekIndex] ?? ''}
              </div>
              <div className="flex flex-col" style={{ gap: CELL_GAP }}>
                {week.map((day) => {
                  const bucket = bucketMap.get(day.key)
                  const value = day.active ? (metric === 'cost' ? 0 : (bucket?.tokens ?? 0)) : 0
                  const level = intensityOf(value, thresholds)
                  const tooltip = `${day.key} · ${t('app.settings.usage.tooltip.tokens', { value: formatCompactTokens(value) })} · ${t(
                    'app.settings.usage.tooltip.requests',
                    { count: bucket?.requests ?? 0 },
                  )}`
                  return (
                    <div
                      key={day.key}
                      role="img"
                      aria-label={tooltip}
                      title={tooltip}
                      className={`rounded-[3px] ${day.active ? INTENSITY_CLASS[level] : 'bg-[color:var(--bg-muted)] opacity-50'}`}
                      style={{ height: CELL_SIZE, width: CELL_SIZE }}
                    />
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
