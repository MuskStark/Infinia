// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: restyled from the upstream
// UsageSettingsPrimitives to the Infinia design tokens; the metric sparkline
// keeps the upstream geometry, tooltips collapse to title attributes.
/*
 * Panel primitives of the usage page (card U7, specs/web/SPEC.md R93): the
 * rounded bordered UsagePanel, the four-cell metric strip with optional
 * sparkline, and the insight cells under it — the overview anatomy of
 * Cherry's UsageSettings.
 */
import type { ReactNode } from 'react'

/** The bordered white panel every usage block lives in. */
export function UsagePanel({
  children,
  testId,
  className = '',
}: {
  children: ReactNode
  testId?: string | undefined
  className?: string | undefined
}): ReactNode {
  return (
    <div
      data-part="usage-panel"
      data-testid={testId}
      className={`flex min-w-0 flex-col overflow-hidden rounded-lg border border-[color:var(--border)] bg-[color:var(--bg)] ${className}`}
    >
      {children}
    </div>
  )
}

/** The 15px semibold section/panel title. */
export function UsagePanelTitle({ children, className = '' }: { children: ReactNode; className?: string | undefined }): ReactNode {
  return (
    <h3 data-part="usage-panel-title" className={`text-[length:var(--fs-14)] font-medium text-[color:var(--text)] ${className}`}>
      {children}
    </h3>
  )
}

/** Tiny SVG polyline of the last values, as upstream's MetricSparkline. */
export function MetricSparkline({ values }: { values: readonly number[] }): ReactNode {
  const recent = values.slice(-64)
  const maxValue = Math.max(...recent, 0)
  const minValue = Math.min(...recent, maxValue)
  const width = 48
  const height = 32
  const step = recent.length > 1 ? width / (recent.length - 1) : width

  const points = recent
    .map((value, index) => {
      const ratio = maxValue === minValue ? 0.5 : (value - minValue) / (maxValue - minValue)
      const x = index * step
      const y = height - ratio * (height - 4) - 2
      return `${x},${y}`
    })
    .join(' ')

  return (
    <div className="flex h-8 w-12 shrink-0 items-center" aria-hidden="true">
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="h-8 w-full text-[color:var(--accent)]">
        <polyline
          points={points}
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="2"
        />
      </svg>
    </div>
  )
}

/**
 * One metric-strip cell: small muted label, large value, optional
 * sparkline and helper line (总成本 / 请求数 / 总 Token 数 / 缓存命中率).
 */
export function MetricCell({
  label,
  value,
  helper,
  trendValues,
  testId,
}: {
  label: string
  value: ReactNode
  helper?: ReactNode | undefined
  trendValues?: readonly number[] | undefined
  testId?: string | undefined
}): ReactNode {
  const hasTrend = (trendValues ?? []).some((trendValue) => trendValue > 0)
  return (
    <div data-part="usage-metric-cell" data-testid={testId} className="flex min-h-24 min-w-0 flex-col bg-[color:var(--bg)] p-3 px-4">
      <div className="text-[length:var(--fs-12)] leading-5 text-[color:var(--text-3)]">{label}</div>
      <div className="mt-2 flex min-h-8 min-w-0 items-center gap-3">
        <div className="min-w-0 flex-1 text-pretty break-words text-[length:var(--fs-18)] leading-6 font-semibold text-[color:var(--text)]">
          {value}
        </div>
        {hasTrend ? <MetricSparkline values={trendValues ?? []} /> : null}
      </div>
      {helper !== undefined && helper !== null ? (
        <div className="mt-auto min-w-0 pt-2 text-pretty text-[length:var(--fs-12)] leading-5 text-[color:var(--text-3)]">{helper}</div>
      ) : null}
    </div>
  )
}

/** One insight cell (活跃天数 / 高峰日 / 用量最高模型 / 日均). */
export function InsightCell({
  label,
  value,
  helper,
  testId,
}: {
  label: string
  value: ReactNode
  helper?: ReactNode | undefined
  testId?: string | undefined
}): ReactNode {
  return (
    <div
      data-part="usage-insight-cell"
      data-testid={testId}
      className="flex min-h-24 min-w-0 flex-col bg-[color:var(--bg)] p-3 px-4"
    >
      <div className="text-[length:var(--fs-12)] leading-5 text-[color:var(--text-3)]">{label}</div>
      <div className="mt-1 min-w-0 break-words text-[length:var(--fs-15)] leading-6 font-semibold text-[color:var(--text)]">{value}</div>
      {helper !== undefined && helper !== null ? (
        <div className="mt-auto min-w-0 break-words pt-1 text-[length:var(--fs-12)] leading-5 text-[color:var(--text-3)]">{helper}</div>
      ) : null}
    </div>
  )
}
