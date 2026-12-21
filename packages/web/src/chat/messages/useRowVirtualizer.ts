// R165 transcript row virtualisation (card W-B, specs/web/SPEC.md R165 ·
// E288; Cherry MessageVirtualList.tsx — AGPL-3.0 read-only reference, the
// parameters only): wraps @tanstack/react-virtual for the transcript. The
// scroll element is the chat page's scroll container (`[data-slot="messages"]`,
// R40) resolved from the list root, which is a CONTENT child — the
// virtualizer's scrollMargin carries the root's offset inside the scroller
// (plus the root's top padding, where the rows block starts) so ranges land
// correctly (TanStack's scroll-margin recipe). Below the 60-node threshold
// (E288's short-list exception) the wrapper stays inert: no scroll element
// resolves, no rows measure, and MessageList renders the pre-virtualisation
// DOM. R40 keeps working unchanged: the rows block carries the full content
// height, so the stick-to-bottom follower's scrollTop write still lands —
// and the scroller is resolved in a LAYOUT effect, before the passive
// stick-to-bottom effect runs, so the first follow sees the laid-out list.
import { useLayoutEffect, useState, type RefObject } from 'react'
import { useVirtualizer, type Virtualizer } from '@tanstack/react-virtual'

/** E288: a transcript of ≤60 timeline nodes renders without the virtualizer. */
export const VIRTUALISE_THRESHOLD_NODES = 60
/** Cherry MessageVirtualList's overscan (R165). */
export const ROW_OVERSCAN = 6
/** R165's transcript row estimate. */
export const ROW_ESTIMATE_PX = 160
/** The list root's top padding (R127 ①, `pt-1.5`): where the rows block starts. */
const LIST_TOP_PADDING_PX = 6

/** The chat page's scroll container (R40); the list root is its content child. */
const SCROLLER_SELECTOR = '[data-slot="messages"]'

/** What MessageList consumes; null fields below the threshold. */
export interface RowVirtualiser {
  virtualiser: Virtualizer<HTMLElement, Element> | null
  /** Height in px of the absolutely positioned rows block (no root paddings). */
  rowsHeightPx: number
  /** The rows block's offset inside the scroller (TanStack scrollMargin). */
  scrollMarginPx: number
  /** R156: drives the scroller to the last row; null below the threshold. */
  scrollToLastRow: (() => void) | null
}

export function useRowVirtualizer(
  count: number,
  listRootRef: RefObject<HTMLDivElement | null>,
  getItemKey: (index: number) => string,
): RowVirtualiser {
  const enabled = count > VIRTUALISE_THRESHOLD_NODES
  const [scroller, setScroller] = useState<HTMLElement | null>(null)
  const [scrollMargin, setScrollMargin] = useState(0)
  useLayoutEffect(() => {
    if (!enabled) {
      setScroller(null)
      setScrollMargin(0)
      return
    }
    const root = listRootRef.current
    const element = root?.closest(SCROLLER_SELECTOR)
    if (root === null || !(element instanceof HTMLElement)) return
    setScroller(element)
    // TanStack's scroll-margin recipe: the rows block's distance from the
    // scroller's top — the root's border-box offset plus the root's top
    // padding — with the scroll already applied to the element added back.
    const measure = (): void => {
      setScrollMargin(
        root.getBoundingClientRect().top - element.getBoundingClientRect().top + LIST_TOP_PADDING_PX + element.scrollTop,
      )
    }
    measure()
    // Content above the list (the reconnect banner) or the viewport resizing
    // shifts the rows; re-read the margin while the scroller resizes.
    const observer = new ResizeObserver(() => {
      measure()
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
    }
  }, [enabled, count, listRootRef])
  const virtualiser = useVirtualizer<HTMLElement, Element>({
    count,
    overscan: ROW_OVERSCAN,
    estimateSize: () => ROW_ESTIMATE_PX,
    getScrollElement: () => scroller,
    // Read the scroller's real offset when the element first resolves, so a
    // session switch into a scrolled transcript opens at the right window.
    initialOffset: () => scroller?.scrollTop ?? 0,
    scrollMargin,
    getItemKey,
    enabled,
  })
  if (!enabled || scroller === null) {
    return { virtualiser: null, rowsHeightPx: 0, scrollMarginPx: 0, scrollToLastRow: null }
  }
  const scrollToLastRow = (): void => {
    if (count > 0) virtualiser.scrollToIndex(count - 1, { align: 'end' })
  }
  return {
    virtualiser,
    // getTotalSize() already excludes the scrollMargin (it is the rows' own
    // span, last.end − scrollMargin) — exactly the sized block's height.
    rowsHeightPx: Math.max(virtualiser.getTotalSize(), 0),
    scrollMarginPx: scrollMargin,
    scrollToLastRow,
  }
}
