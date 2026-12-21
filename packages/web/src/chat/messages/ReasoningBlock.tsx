/*
 * Collapsible reasoning block, following Cherry Studio's ThinkingBlock /
 * ThinkingEffect / thinkingPreview design (components/chat/messages/blocks,
 * design ported; AGPL-3.0 like this repo): one full-width row — title, a
 * three-dot indicator while streaming, a single-line inline preview of the
 * latest completed sentence, and a chevron at the far right — above a muted
 * Markdown panel when expanded. While streaming and expanded the panel is
 * height-capped and follows the bottom until the user scrolls up. The
 * streaming preview is held on screen for at least a second per change so
 * it never flickers; the collapsed settled preview is the first completed
 * sentence/line. The pulse is dropped entirely under prefers-reduced-motion.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import {
  scanThinkingPreview,
  settledThinkingPreview,
  type ThinkingPreviewScanState,
} from './thinkingPreview.js'
import { useElapsedSeconds } from './useElapsedSeconds.js'
import { useReducedMotion } from './useReducedMotion.js'

const PREVIEW_MIN_DISPLAY_MS = 1000

const PANEL_BASE_CLASS =
  'mt-1.5 rounded-xl bg-[color:var(--bg-muted)] px-4 py-3 text-[length:var(--fs-13)] leading-5 text-[color:var(--text-3)]'
const PANEL_CAPPED_CLASS = `${PANEL_BASE_CLASS} max-h-[min(32rem,60dvh)] overflow-auto`

/** The minimum-display rule does not delay the first fill: an empty preview switches immediately. */
function previewIsEmpty(value: string): boolean {
  return value === ''
}

/**
 * Holds a changing string on screen for at least `minimumDurationMs` per
 * change (the streaming reasoning preview must not flicker). Ported from
 * Cherry Studio's useMinimumDisplayDuration idea, specialized to strings:
 * changes bypassing the rule apply at once; a held change swaps in when its
 * timer fires.
 */
function useMinimumDisplayDuration(nextValue: string, enabled: boolean): string {
  const [, setRenderVersion] = useState(0)
  const displayValueRef = useRef(nextValue)
  const lastChangeAtRef = useRef(Date.now())
  const pendingValueRef = useRef<string | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const clearPendingTimer = (): void => {
      if (timerRef.current === null) return
      clearTimeout(timerRef.current)
      timerRef.current = null
    }

    const currentValue = displayValueRef.current
    if (currentValue === nextValue) {
      pendingValueRef.current = null
      return clearPendingTimer()
    }
    if (!enabled || previewIsEmpty(currentValue)) {
      pendingValueRef.current = null
      clearPendingTimer()
      displayValueRef.current = nextValue
      lastChangeAtRef.current = Date.now()
      return clearPendingTimer
    }

    pendingValueRef.current = nextValue
    const remainingMs = Math.max(0, PREVIEW_MIN_DISPLAY_MS - (Date.now() - lastChangeAtRef.current))
    clearPendingTimer()
    timerRef.current = setTimeout(() => {
      const pendingValue = pendingValueRef.current
      if (pendingValue === null) return
      pendingValueRef.current = null
      timerRef.current = null
      displayValueRef.current = pendingValue
      lastChangeAtRef.current = Date.now()
      setRenderVersion((version) => version + 1)
    }, remainingMs)
    return clearPendingTimer
  }, [enabled, nextValue])

  const currentValue = displayValueRef.current
  if (!enabled || previewIsEmpty(currentValue) || currentValue === nextValue) return nextValue
  return currentValue
}

function Chevron({ expanded }: { expanded: boolean }): ReactNode {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className={
        // Card U-C (Cherry ThinkingEffect.tsx:27): the chevron sits at 60%
        // opacity and turns fully opaque when the trigger row is hovered.
        'ml-auto h-3.5 w-3.5 flex-none opacity-60 transition-[transform,opacity] group-hover:opacity-100' +
        (expanded ? ' rotate-180' : '')
      }
    >
      <path
        d="M3.5 6 8 10.5 12.5 6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export interface ReasoningBlockProps {
  /** The reasoning text accumulated so far. */
  text: string
  /** True while the reasoning part is still open (message deltas arriving). */
  streaming: boolean
  /** Expanded on first render; defaults to collapsed (preview only). */
  defaultExpanded?: boolean
  /**
   * Settled duration of the reasoning part in milliseconds, when the view
   * carries it (`durationMs` / `startedAt`+`endedAt`). Preferred over the
   * client-side wall-clock timer; undefined falls back to it.
   */
  durationMs?: number | undefined
  /** Injected Markdown renderer for the expanded panel (the list passes its own through). */
  renderMarkdown: (text: string) => ReactNode
}

export function ReasoningBlock({
  text,
  streaming,
  defaultExpanded = false,
  durationMs,
  renderMarkdown,
}: ReasoningBlockProps): ReactNode {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState<boolean>(defaultExpanded)
  const reducedMotion = useReducedMotion()
  // The live title no longer ticks (specs/web R99): the wall-clock total only
  // feeds the settled fallback when the part carries no timestamps.
  const { totalSeconds } = useElapsedSeconds(streaming)
  const settledSeconds =
    durationMs !== undefined ? Math.max(0, Math.round(durationMs / 1000)) : totalSeconds

  // Incremental scan across renders: the state ref resumes where the last
  // scan stopped, so a growing reasoning part never rescans from scratch.
  const scanStateRef = useRef<ThinkingPreviewScanState | undefined>(undefined)
  const scanResult = useMemo(
    () => (streaming ? scanThinkingPreview(text, scanStateRef.current) : undefined),
    [streaming, text],
  )
  useEffect(() => {
    scanStateRef.current = scanResult?.state
  }, [scanResult])
  const streamingPreview = useMinimumDisplayDuration(scanResult?.preview ?? '', streaming)
  const settledPreview = useMemo(() => (streaming ? '' : settledThinkingPreview(text)), [streaming, text])
  const preview = streaming ? streamingPreview : settledPreview

  const panelRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const panel = panelRef.current
    if (panel === null || !expanded || !streaming || typeof ResizeObserver === 'undefined') return
    let following = true
    const observer = new ResizeObserver(() => {
      if (following) panel.scrollTop = panel.scrollHeight
    })
    observer.observe(panel)
    if (panel.firstElementChild !== null) observer.observe(panel.firstElementChild)
    const onScroll = (): void => {
      // Stop following once the user scrolls up beyond the 2px tolerance.
      following = panel.scrollHeight - panel.scrollTop - panel.clientHeight <= 2
    }
    panel.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      observer.disconnect()
      panel.removeEventListener('scroll', onScroll)
    }
  }, [expanded, streaming, text])

  let title: string
  // specs/web R99 (card U9): Cherry's ThinkingBlock titles — 思考中 while the
  // part streams (with the beat dots), 已深度思考 once settled. The duration
  // rides along in the settled title (the card's with-duration requirement;
  // Cherry 2.2.6 itself drops it — reported deviation).
  if (streaming) title = t('app.chat.reasoning.thinking')
  else if (settledSeconds !== null) title = t('app.chat.reasoning.thought', { seconds: settledSeconds })
  else title = t('app.chat.reasoning.title')

  return (
    // Card U-C (Cherry ThinkingEffect.tsx:18 + MessagePartsRenderer.tsx:2273):
    // the block adds no extra top/bottom margin — the frame's rows column
    // spaces everything 4px apart — and the trigger row is a 28px-minimal,
    // 8px-rounded bar with 2px vertical padding.
    <section data-part="reasoning">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => {
          setExpanded((value) => !value)
        }}
        className="group flex min-h-7 w-full cursor-pointer items-center gap-1.5 rounded-[var(--r-sm)] border-0 bg-transparent py-0.5 text-left text-[length:var(--fs-13)] text-[color:var(--text-3)] transition-colors hover:text-[color:var(--text-2)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
      >
        <span data-part="reasoning-title">{title}</span>
        {streaming && !reducedMotion ? (
          <span
            aria-hidden="true"
            data-part="reasoning-pulse"
            className="flex flex-none items-center gap-0.5 text-[color:var(--text-3)]"
          >
            {/* Card V-C (audit 1.11; Cherry ThinkingBlock.tsx:179-191 runs its
                BeatLoader at speedMultiplier 0.8 ≈ 1.25s per bounce — the
                dots stay 4px, only the pacing changes). */}
            <span className="h-1 w-1 rounded-full bg-current animate-bounce" style={{ animationDuration: '1.25s' }} />
            <span
              className="h-1 w-1 rounded-full bg-current animate-bounce"
              style={{ animationDelay: '150ms', animationDuration: '1.25s' }}
            />
            <span
              className="h-1 w-1 rounded-full bg-current animate-bounce"
              style={{ animationDelay: '300ms', animationDuration: '1.25s' }}
            />
          </span>
        ) : null}
        {preview !== '' ? (
          <span
            data-part="reasoning-preview"
            // Card V-C (audit 1.13; Cherry ThinkingBlock.tsx:188): a hard
            // single-line cut, no ellipsis.
            className="min-w-0 flex-1 overflow-hidden whitespace-nowrap text-[length:var(--fs-13)] leading-5 text-[color:var(--text-3)]"
          >
            {preview}
          </span>
        ) : null}
        <Chevron expanded={expanded} />
      </button>
      {expanded && text !== '' ? (
        <div
          ref={panelRef}
          data-part="reasoning-text"
          className={streaming ? PANEL_CAPPED_CLASS : PANEL_BASE_CLASS}
        >
          {renderMarkdown(text)}
        </div>
      ) : null}
    </section>
  )
}
