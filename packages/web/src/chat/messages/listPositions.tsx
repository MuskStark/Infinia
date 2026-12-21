import type { SessionView } from '@infinia/v2-client'
import type { Virtualizer } from '@tanstack/react-virtual'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'

import { createBottomFollower, scrollToBottom, type BottomFollower } from '../layout/scroll.js'
import type { TimelineNode } from './ContextBoundaryRow.js'
import type { TimelineGroup } from './turnGroups.js'

/**
 * The two position behaviours of the message list (card R151 ②), kept apart
 * from the row renderer: sticking to the bottom while the transcript grows
 * (R40), and the 对话锚点 rail that jumps between user messages.
 */

/** One rail stop: the user message's ids, its mounted-row ordinal (the DOM
 * path) and its timeline node index (the virtualised path, card W-C item A). */
interface AnchorStop {
  turnId: string
  text: string
  ordinal: number
  nodeIndex: number
}

// The stop dot of R151 ② — the inactive class is exactly the pre-item-A
// string (the short-list DOM stays byte-for-byte); the active swap replaces
// the base fill instead of stacking an override (no weight-tie pairs).
const ANCHOR_DOT_CLASS =
  'size-1.5 cursor-pointer rounded-full border-0 bg-[color:var(--text-3)] p-0 transition-colors hover:bg-[color:var(--accent)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'
const ANCHOR_DOT_ACTIVE_CLASS =
  'size-1.5 cursor-pointer rounded-full border-0 bg-[color:var(--accent)] p-0 transition-colors focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

export interface StickToBottom {
  /** Whether R40's pin is armed (false = the reader scrolled away). */
  pinned: boolean
  /**
   * Card V-C (R156): drives the scroll container back to its bottom (the
   * scroll-to-bottom button); the pin re-arms through the follower's normal
   * `sync` on the scroll event this fires.
   */
  scrollToBottom: () => void
}

export function useStickToBottom(view: SessionView, listRootRef: RefObject<HTMLDivElement | null>): StickToBottom {
  const followerRef = useRef<BottomFollower | null>(null)
  if (followerRef.current === null) followerRef.current = createBottomFollower()
  const scrollerRef = useRef<HTMLElement | null>(null)
  const onScrollRef = useRef<(() => void) | null>(null)
  // Card V-C: the follower's pin mirrored into state, so the list re-renders
  // when a `sync` disarms it (the scroll-to-bottom button).
  const [pinned, setPinned] = useState(true)
  useEffect(() => {
    const scroller = listRootRef.current?.closest('[data-slot="messages"]')
    if (!(scroller instanceof HTMLElement)) return
    if (scrollerRef.current !== scroller) {
      const onScroll = (): void => {
        followerRef.current?.sync(scroller)
        setPinned(followerRef.current?.pinned() ?? true)
      }
      onScrollRef.current = onScroll
      scroller.addEventListener('scroll', onScroll)
      scrollerRef.current = scroller
    }
    if (view.timeline.length > 0) followerRef.current?.follow(scroller)
    return () => {
      if (onScrollRef.current !== null && scrollerRef.current === scroller) {
        scroller.removeEventListener('scroll', onScrollRef.current)
        scrollerRef.current = null
        onScrollRef.current = null
      }
    }
  }, [view, listRootRef])
  const scrollToBottomNow = useCallback(() => {
    const scroller = scrollerRef.current
    if (scroller !== null) scrollToBottom(scroller)
  }, [])
  return { pinned, scrollToBottom: scrollToBottomNow }
}

/** 对话导航按钮=对话锚点: one stop per user message; `null` groups = the rail is off. */
export function MessageAnchorRail({
  groups,
  listRootRef,
  virtualiser = null,
  timelineNodes = [],
}: {
  groups: readonly TimelineGroup[] | null
  listRootRef: RefObject<HTMLDivElement | null>
  /**
   * Card W-C item A (R165): non-null above the virtualisation threshold, so
   * a stop whose row sits outside the mounted window can still be reached —
   * the click drives the virtualizer's `scrollToIndex`.
   */
  virtualiser?: Virtualizer<HTMLElement, Element> | null
  /** The interleaved walk; maps each stop to its timeline node index. */
  timelineNodes?: readonly TimelineNode[]
}): ReactNode {
  const { t } = useTranslation()
  // R151 ②: 对话导航按钮=对话锚点 — one stop per user message, rendered as a
  // sticky rail so it stays in view while the transcript scrolls. The walk
  // carries each stop's timeline node index beside its mounted-row ordinal.
  const userStops = useMemo(() => {
    if (groups === null) return [] as AnchorStop[]
    const stops: AnchorStop[] = []
    timelineNodes.forEach((node, nodeIndex) => {
      if (node.kind === 'group' && node.group.kind === 'user') {
        stops.push({ turnId: node.group.entry.turnId, text: node.group.entry.text, ordinal: stops.length, nodeIndex })
      }
    })
    return stops
  }, [groups, timelineNodes])
  const scrollToUserStop = useCallback(
    (stop: AnchorStop): void => {
      // Above the threshold the row may be unmounted: drive the virtualizer
      // to the stop's timeline node — align center is the DOM path's
      // `block: 'center'` — and the row mounts into view. Below it the
      // mounted-row query is exact and nothing changes.
      if (virtualiser !== null) {
        virtualiser.scrollToIndex(stop.nodeIndex, { align: 'center' })
        return
      }
      const rows = listRootRef.current?.querySelectorAll('[data-part="user-message"]')
      const target = rows?.[stop.ordinal]
      if (target instanceof HTMLElement) target.scrollIntoView({ block: 'center' })
    },
    [virtualiser, listRootRef],
  )
  // Card W-C item A: the active-stop highlight follows the scroller.
  // Derived from the virtualizer's scroll offset — the node at the offset is
  // the last user message at or above the viewport top — so it works while
  // rows outside the window are unmounted; the virtualizer re-renders the
  // list on every scroll, so this recomputes live. Below the threshold
  // nothing changes: no stop is highlighted.
  let activeOrdinal = -1
  if (virtualiser !== null && userStops.length > 0) {
    // The measurements carry the scroll margin, so the raw scroll offset
    // lands directly (virtual-core resolves it with the same helper it uses
    // internally for the range).
    const head = virtualiser.getVirtualItemForOffset(virtualiser.scrollOffset ?? 0)
    const headIndex = head?.index
    if (headIndex !== undefined) {
      for (const stop of userStops) {
        if (stop.nodeIndex > headIndex) break
        activeOrdinal = stop.ordinal
      }
    }
  }

  if (userStops.length === 0) return null
  return (
    <div className="sticky top-1/2 h-0 w-full">
      <nav
        data-part="message-anchor-rail"
        aria-label={t('app.chat.messages.anchor.aria')}
        className="absolute right-0 flex -translate-y-1/2 flex-col gap-1.5"
      >
        {userStops.map((stop) => (
          <button
            key={`anchor:${stop.turnId}`}
            type="button"
            data-part="message-anchor"
            aria-label={stop.text === '' ? t('app.chat.title.new') : stop.text}
            aria-current={stop.ordinal === activeOrdinal ? 'true' : undefined}
            data-active={stop.ordinal === activeOrdinal ? 'true' : undefined}
            onClick={() => {
              scrollToUserStop(stop)
            }}
            className={stop.ordinal === activeOrdinal ? ANCHOR_DOT_ACTIVE_CLASS : ANCHOR_DOT_CLASS}
          />
        ))}
      </nav>
    </div>
  )
}
