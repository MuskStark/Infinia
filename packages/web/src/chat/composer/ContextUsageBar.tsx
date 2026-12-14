/*
 * Context usage bar (card F2.16): a thin gauge above the composer showing how
 * much of the model's context window the session has used. The client folds
 * `usage.updated` into `SessionView.usage` (inputTokens / outputTokens /
 * contextWindow) and `context.compacted` into `lastCompaction`, so the shell
 * maps those to `usedTokens` / `windowTokens` / `compacted` — this component
 * stays pure display. Past 80% the gauge turns honey (--accent, the design's
 * warning colour). The compaction notice ("已压缩更早的内容") appears while
 * `compacted` is set and hides for good once dismissed (a new compaction
 * shows it again).
 *
 * Card U21 (specs/web/SPEC.md R151): 上下文用量显示格式=精确 swaps the compact
 * percent readout for the exact `used / window` token counts.
 *
 * With no known window (`windowTokens <= 0`) a ratio is undefined, so nothing
 * renders rather than showing a misleading 0%.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { ContextUsageFormat } from '../../state/chatPrefs.js'

export interface ContextUsageBarProps {
  /** Tokens already in the context (SessionView.usage totals). */
  usedTokens: number
  /** Context window size; `<= 0` (unknown) renders nothing. */
  windowTokens: number
  /** True while the last compaction notice should be visible. */
  compacted?: boolean | undefined
  /** Called once when the user dismisses the compaction notice. */
  onDismissCompacted?: (() => void) | undefined
  /** R151 ②: 紧凑 (default) renders the percent; 精确 renders the counts. */
  format?: ContextUsageFormat | undefined
}

/** The design's warning threshold: past 80% the gauge is honey. */
const HONEY_THRESHOLD = 0.8

export function ContextUsageBar({
  usedTokens,
  windowTokens,
  compacted,
  onDismissCompacted,
  format = 'compact',
}: ContextUsageBarProps): ReactNode {
  const { t } = useTranslation()
  const [dismissed, setDismissed] = useState(false)

  // A fresh compaction re-shows the notice even after an earlier dismissal.
  useEffect(() => {
    if (compacted === true) setDismissed(false)
  }, [compacted])

  if (!(windowTokens > 0)) return null

  const ratio = Math.min(Math.max(usedTokens / windowTokens, 0), 1)
  const percent = Math.round(ratio * 100)
  const honey = ratio > HONEY_THRESHOLD
  const showCompacted = compacted === true && !dismissed

  const dismiss = (): void => {
    setDismissed(true)
    onDismissCompacted?.()
  }

  return (
    <>
      {showCompacted ? (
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
            onClick={dismiss}
            className={
              'grid h-5 w-5 cursor-pointer place-items-center rounded-full border-0 ' +
              'bg-transparent text-[length:var(--fs-13)] text-[color:var(--text-2)] ' +
              'hover:bg-[color:var(--bg-hover)]'
            }
          >
            ×
          </button>
        </div>
      ) : null}
      <div
        data-part="context-usage-bar"
        data-honey={honey ? 'true' : 'false'}
        className="mb-1.5 flex items-center gap-2 px-1 text-[length:var(--fs-12)]"
      >
        <div
          role="progressbar"
          aria-label={t('app.chat.context.usage', { percent })}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="h-1 min-w-0 flex-1 overflow-hidden rounded-[var(--r-pill)] bg-[color:var(--bg-muted)]"
        >
          <div
            data-part="context-usage-fill"
            className={
              'h-full rounded-[var(--r-pill)] ' +
              (honey ? 'bg-[color:var(--accent)]' : 'bg-[color:var(--text-3)]')
            }
            style={{ width: `${percent}%` }}
          />
        </div>
        <span
          data-part="context-usage-percent"
          data-format={format}
          className={
            'font-variant-numeric tabular-nums ' +
            (honey ? 'text-[color:var(--accent)]' : 'text-[color:var(--text-2)]')
          }
        >
          {format === 'exact'
            ? t('app.chat.context.usageExact', {
                used: usedTokens.toLocaleString(),
                window: windowTokens.toLocaleString(),
              })
            : `${percent}%`}
        </span>
      </div>
    </>
  )
}
