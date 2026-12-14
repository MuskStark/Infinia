/*
 * Context usage control (card F2.16, redrawn to Cherry's ChatComposerContextUsage
 * on 2026-12-14): a 20 px ring in the composer's right-hand button group whose
 * arc is the share of the model's context window the session has used. The
 * ring is green up to one third, blends to amber at two thirds and to red when
 * full (Cherry's `getContextUsageColor`). Hovering (or focusing) it opens a
 * small card with the gauge and `used / window (percent)`.
 *
 * The client folds `usage.updated` into `SessionView.usage` (inputTokens /
 * outputTokens / contextWindow) and `context.compacted` into `lastCompaction`,
 * so the shell maps those to `usedTokens` / `windowTokens` — this file stays
 * pure display. With no known window (`windowTokens <= 0`) a ratio is
 * undefined, so nothing renders rather than showing a misleading 0%.
 *
 * The compaction notice ("已压缩更早的内容") sits above the composer box while
 * `compacted` is set and hides once dismissed (a new compaction shows it again).
 *
 * Card U21 (specs/web/SPEC.md R151): 上下文用量显示格式=精确 shows exact token
 * counts in the hover card; 精确's default 紧凑 shows compact ones (12.3K / 128K).
 */
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Tooltip } from '@infinia/v2-ui'

import type { ContextUsageFormat } from '../../state/chatPrefs.js'

export interface ContextUsageControlProps {
  /** Tokens already in the context (SessionView.usage totals). */
  usedTokens: number
  /** Context window size; `<= 0` (unknown) renders nothing. */
  windowTokens: number
  /** True while a turn is running (the ring pulses). */
  busy?: boolean | undefined
  /** R151 ②: `compact` (default) shows 12.3K-style counts, `exact` shows every digit. */
  format?: ContextUsageFormat | undefined
}

export interface ContextCompactionNoticeProps {
  /** True while the notice should be visible. */
  compacted: boolean
  /** Called when the user dismisses the notice. */
  onDismiss?: (() => void) | undefined
}

/** Cherry's reviewed amber midpoint of the green → red ramp. */
const AMBER = 'oklch(0.83 0.164 84)'

export function normalizeContextPercentage(percentage: number): number {
  return Number.isFinite(percentage) ? Math.round(Math.min(100, Math.max(0, percentage))) : 0
}

/** The ring colour for a 0–100 percentage: green → amber (at 50) → red. */
export function contextUsageColor(percentage: number): string {
  const value = normalizeContextPercentage(percentage)
  if (value <= 50) {
    const warningWeight = value * 2
    return `color-mix(in oklch, var(--success) ${100 - warningWeight}%, ${AMBER} ${warningWeight}%)`
  }
  const destructiveWeight = (value - 50) * 2
  return `color-mix(in oklch, ${AMBER} ${100 - destructiveWeight}%, var(--danger) ${destructiveWeight}%)`
}

/** The hover card surface: Cherry overrides the tooltip default the same way. */
const CARD_SURFACE =
  'w-64 max-w-64 rounded-md border border-[color:var(--border)] bg-[color:var(--bg)] p-3 ' +
  'text-[length:var(--fs-12)] text-[color:var(--text)] shadow-[var(--shadow-md)]'

/** `12345` → `12.3K`; values under 1000 stay plain. */
export function compactTokenCount(tokens: number): string {
  return tokens.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 })
}

const RING_CLASS =
  'relative inline-grid size-5 shrink-0 cursor-help place-items-center rounded-full border-0 bg-transparent p-0 ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none' +
  '[background:conic-gradient(var(--context-usage-color)_var(--context-usage-progress),var(--border-subtle)_0)]'

export function ContextUsageControl({ usedTokens, windowTokens, busy = false, format = 'compact' }: ContextUsageControlProps): ReactNode {
  const { t } = useTranslation()
  if (!(windowTokens > 0) || !Number.isFinite(usedTokens)) return null

  const percentage = normalizeContextPercentage((usedTokens / windowTokens) * 100)
  const counts =
    format === 'exact'
      ? { used: usedTokens.toLocaleString(), window: windowTokens.toLocaleString() }
      : { used: compactTokenCount(usedTokens), window: compactTokenCount(windowTokens) }
  const line = t('app.chat.context.usageLine', { ...counts, percent: percentage })
  const title = t('app.chat.context.usageTitle')

  return (
    <Tooltip
      placement="top"
      classNames={{ content: CARD_SURFACE }}
      showArrow={false}
      content={
        <div data-part="context-usage-card" className="space-y-2">
          <h3 className="font-medium">{title}</h3>
          <div
            role="meter"
            aria-label={title}
            aria-valuemin={0}
            aria-valuemax={windowTokens}
            aria-valuenow={Math.min(windowTokens, Math.max(0, usedTokens))}
            className="h-1.5 w-full overflow-hidden rounded-[var(--r-pill)] bg-[color:var(--bg-muted)]"
          >
            <div
              data-part="context-usage-fill"
              className={'h-full rounded-[var(--r-pill)]' + (busy ? ' animate-pulse' : '')}
              style={{ width: `${percentage}%`, background: contextUsageColor(percentage) }}
            />
          </div>
          <p data-part="context-usage-line" data-format={format} className="tabular-nums">
            {line}
          </p>
        </div>
      }
    >
      <span
        tabIndex={0}
        data-part="context-usage-ring"
        data-percent={percentage}
        role="meter"
        aria-label={t('app.chat.context.usage', { percent: percentage })}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percentage}
        aria-busy={busy || undefined}
        className={RING_CLASS + (busy ? ' animate-pulse' : '')}
        style={
          {
            '--context-usage-color': contextUsageColor(percentage),
            '--context-usage-progress': `${percentage}%`,
          } as React.CSSProperties
        }
      >
        {/* The hole of the ring: the composer surface. */}
        <span aria-hidden className="absolute inset-[2px] rounded-full bg-[color:var(--bg)]" />
      </span>
    </Tooltip>
  )
}

export function ContextCompactionNotice({ compacted, onDismiss }: ContextCompactionNoticeProps): ReactNode {
  const { t } = useTranslation()
  const [dismissed, setDismissed] = useState(false)

  // A fresh compaction re-shows the notice even after an earlier dismissal.
  useEffect(() => {
    if (compacted) setDismissed(false)
  }, [compacted])

  if (!compacted || dismissed) return null

  return (
    <div
      data-part="context-compacted"
      role="status"
      className={
        'mb-1 flex items-center gap-1.5 rounded-[var(--r-sm)] border ' +
        'border-[color:var(--accent-line)] bg-[color:var(--accent-soft)] px-3 py-1.5 ' +
        'text-[length:var(--fs-13)] text-[color:var(--text-2)]'
      }
    >
      <span className="flex-1">{t('app.chat.context.compacted')}</span>
      <button
        type="button"
        data-part="context-compacted-dismiss"
        aria-label={t('app.chat.context.compactedDismiss')}
        onClick={() => {
          setDismissed(true)
          onDismiss?.()
        }}
        className={
          'grid h-5 w-5 cursor-pointer place-items-center rounded-full border-0 ' +
          'bg-transparent text-[length:var(--fs-13)] text-[color:var(--text-2)] ' +
          'hover:bg-[color:var(--bg-hover)]'
        }
      >
        ×
      </button>
    </div>
  )
}
