/*
 * The analysis chart of the usage page (specs/web R93 〔2026-12-13 修订〕): a
 * dependency-free SVG over the series `buildAnalysis` returns — grouped
 * bars, one line per group, or a share pie for the whole window. It only
 * draws what the model computed; axis labels collapse to `title` attributes.
 */
import type { ReactNode } from 'react'

import { formatCompactTokens } from '../../usageStore.js'
import { SERIES_COLORS, type AnalysisResult, type ChartKind } from './analysisModel.js'

const WIDTH = 640
const HEIGHT = 220
const PAD_LEFT = 46
const PAD_RIGHT = 12
const PAD_TOP = 12
const PAD_BOTTOM = 26
const PLOT_WIDTH = WIDTH - PAD_LEFT - PAD_RIGHT
const PLOT_HEIGHT = HEIGHT - PAD_TOP - PAD_BOTTOM
const TICKS = 4

const LABEL_CLASS = 'fill-[color:var(--text-3)] text-[10px]'
const GRID_CLASS = 'stroke-[color:var(--border)]'

function colorOf(index: number): string {
  return SERIES_COLORS[index % SERIES_COLORS.length] ?? SERIES_COLORS[0]!
}

/** `2026-12-01` / `2026-11-30` → `12-01`; a month or `total` stays as is. */
function shortLabel(label: string): string {
  return label.length === 10 ? label.slice(5) : label
}

export function UsageChart({
  kind,
  result,
  hidden,
}: {
  kind: ChartKind
  result: AnalysisResult
  /** Groups the legend switched off. */
  hidden: ReadonlySet<string>
}): ReactNode {
  const visible = result.groups.filter((group) => !hidden.has(group))
  if (visible.length === 0 || result.points.length === 0) return null

  const maxValue = Math.max(
    1,
    ...result.points.map((point) => visible.reduce((best, group) => Math.max(best, point.values[group] ?? 0), 0)),
  )
  const plotBottom = PAD_TOP + PLOT_HEIGHT

  if (kind === 'pie') {
    const total = visible.reduce((sum, group) => sum + (result.totals[group] ?? 0), 0)
    const radius = Math.min(PLOT_WIDTH, PLOT_HEIGHT) / 2 - 8
    const centre = { x: PAD_LEFT + PLOT_WIDTH / 2, y: PAD_TOP + PLOT_HEIGHT / 2 }
    const circumference = 2 * Math.PI * radius
    let offset = 0
    const shares = visible
      .map((group, index) => {
        const value = total > 0 ? (result.totals[group] ?? 0) / total : 0
        const arc = { group, color: colorOf(result.groups.indexOf(group)), value, dash: `${value * circumference} ${circumference}`, offset }
        offset += value
        return arc
      })
      .filter((share) => share.value > 0)
    return (
      <svg data-part="usage-chart" data-chart="pie" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" className="w-full">
        <g transform={`rotate(-90 ${centre.x} ${centre.y})`}>
          {shares.map((share) => (
            <circle
              key={share.group}
              cx={centre.x}
              cy={centre.y}
              r={radius}
              fill="none"
              stroke={share.color}
              strokeWidth={radius}
              strokeDasharray={share.dash}
              strokeDashoffset={-share.offset * circumference}
            >
              <title>{`${share.group}: ${formatCompactTokens(result.totals[share.group] ?? 0)} (${Math.round(share.value * 100)}%)`}</title>
            </circle>
          ))}
        </g>
        <text x={centre.x} y={centre.y + 4} textAnchor="middle" className="fill-[color:var(--text)] text-[12px] font-medium">
          {formatCompactTokens(total)}
        </text>
      </svg>
    )
  }

  const bucketWidth = PLOT_WIDTH / result.points.length
  const barWidth = (bucketWidth * 0.8) / Math.max(1, visible.length)
  const xOf = (index: number, groupIndex: number): number =>
    PAD_LEFT + index * bucketWidth + bucketWidth * 0.1 + groupIndex * barWidth

  return (
    <svg data-part="usage-chart" data-chart={kind} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" className="w-full">
      {/* Grid and y-axis ticks. */}
      {Array.from({ length: TICKS + 1 }, (_, tick) => {
        const ratio = tick / TICKS
        const y = plotBottom - ratio * PLOT_HEIGHT
        return (
          <g key={`tick-${tick}`}>
            <line x1={PAD_LEFT} x2={WIDTH - PAD_RIGHT} y1={y} y2={y} className={GRID_CLASS} strokeWidth={0.5} />
            <text x={PAD_LEFT - 6} y={y + 3} textAnchor="end" className={LABEL_CLASS}>
              {formatCompactTokens(Math.round(maxValue * ratio))}
            </text>
          </g>
        )
      })}
      {kind === 'bar'
        ? result.points.map((point, index) =>
            visible.map((group, groupIndex) => {
              const value = point.values[group] ?? 0
              const height = (value / maxValue) * PLOT_HEIGHT
              return (
                <rect
                  key={`${point.label}-${group}`}
                  x={xOf(index, groupIndex)}
                  y={plotBottom - height}
                  width={Math.max(1, barWidth - 1)}
                  height={Math.max(0, height)}
                  rx={2}
                  fill={colorOf(result.groups.indexOf(group))}
                >
                  <title>{`${point.label} · ${group}: ${formatCompactTokens(value)}`}</title>
                </rect>
              )
            }),
          )
        : visible.map((group) => {
            const path = result.points
              .map((point, index) => `${index === 0 ? 'M' : 'L'}${PAD_LEFT + index * bucketWidth + bucketWidth / 2},${plotBottom - ((point.values[group] ?? 0) / maxValue) * PLOT_HEIGHT}`)
              .join(' ')
            return (
              <g key={group}>
                <path d={path} fill="none" stroke={colorOf(result.groups.indexOf(group))} strokeWidth={2} strokeLinejoin="round">
                  <title>{group}</title>
                </path>
                {result.points.map((point, index) => (
                  <circle
                    key={`${point.label}-${group}`}
                    cx={PAD_LEFT + index * bucketWidth + bucketWidth / 2}
                    cy={plotBottom - ((point.values[group] ?? 0) / maxValue) * PLOT_HEIGHT}
                    r={2.5}
                    fill={colorOf(result.groups.indexOf(group))}
                  >
                    <title>{`${point.label} · ${group}: ${formatCompactTokens(point.values[group] ?? 0)}`}</title>
                  </circle>
                ))}
              </g>
            )
          })}
      {/* At most eight x-axis labels, evenly spaced. */}
      {result.points.map((point, index) => {
        const step = Math.max(1, Math.ceil(result.points.length / 8))
        if (index % step !== 0 && index !== result.points.length - 1) return null
        return (
          <text
            key={`label-${point.label}`}
            x={kind === 'line' ? PAD_LEFT + index * bucketWidth + bucketWidth / 2 : PAD_LEFT + index * bucketWidth + bucketWidth / 2}
            y={HEIGHT - 8}
            textAnchor="middle"
            className={LABEL_CLASS}
          >
            {shortLabel(point.label)}
          </text>
        )
      })}
    </svg>
  )
}
