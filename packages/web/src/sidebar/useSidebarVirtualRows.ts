// R165 sidebar row virtualisation (card W-F, specs/web/SPEC.md R165 · E288;
// Cherry MessageVirtualList.tsx / TopicListBody — AGPL-3.0 read-only
// reference, the parameters only): wraps @tanstack/react-virtual for the
// session bar's flattened row matrix. The virtual scroll element IS the
// sidebar's scroll region (the `min-h-0 flex-1 overflow-y-auto` div — it
// arrives by ref, no selector, so nothing in the DOM changes). Project-group
// headers and the 新对话 rows are PART of the matrix (they arrive as their
// own entries with their own estimates and are measured dynamically — the
// matrix is never virtualised "inside" a group); the search field and the
// empty states stay outside it. Below the 120-row threshold (E288's
// short-list exception) the wrapper stays inert: no virtualizer, and the
// sidebar renders the pre-virtualisation DOM byte-identically. The threshold
// counts ROWS (an expanded group's ProjectRow is two rows: header + 新对话),
// while the window runs over matrix entries.
import { useLayoutEffect, useState } from 'react'
import type { RefObject } from 'react'
import { useVirtualizer, type Virtualizer } from '@tanstack/react-virtual'

/** E288: a sidebar of ≤120 rows renders without the virtualizer. */
export const SIDEBAR_VIRTUALISE_THRESHOLD_ROWS = 120
/** Cherry MessageVirtualList's overscan (R165). */
export const SIDEBAR_ROW_OVERSCAN = 6
/** R165's sidebar row estimate: the row is h-8. */
export const SIDEBAR_ROW_ESTIMATE_PX = 32
/**
 * A group entry's estimate: the 32px header line plus the 28px 新对话 row and
 * the 4px spacing the legacy gap-1 renders. Dynamic measurement corrects it.
 */
export const SIDEBAR_GROUP_ESTIMATE_PX = 64

export interface SidebarVirtualRowsOptions {
  /** The matrix entry count the window runs over. */
  count: number
  /**
   * The flattened ROW count the threshold compares (R165 counts rows, not
   * entries: an expanded group's header + 新对话 row are two rows).
   */
  rowCount: number
  /** The sidebar's scroll region (`min-h-0 flex-1 overflow-y-auto`). */
  scrollerRef: RefObject<HTMLElement | null>
  estimateSize: (index: number) => number
  getItemKey: (index: number) => string
}

/** What SessionSidebar consumes; a null virtualiser = the legacy DOM. */
export interface SidebarVirtualRows {
  virtualiser: Virtualizer<HTMLElement, Element> | null
  /** Height in px of the absolutely positioned rows block. */
  rowsHeightPx: number
  /** The matrix block's offset inside the scroller (TanStack scrollMargin). */
  scrollMarginPx: number
}

export function useSidebarVirtualRows(options: SidebarVirtualRowsOptions): SidebarVirtualRows {
  const { count, rowCount, scrollerRef, estimateSize, getItemKey } = options
  const enabled = rowCount > SIDEBAR_VIRTUALISE_THRESHOLD_ROWS
  const [scroller, setScroller] = useState<HTMLElement | null>(null)
  const [scrollMargin, setScrollMargin] = useState(0)
  useLayoutEffect(() => {
    if (!enabled) {
      setScroller(null)
      setScrollMargin(0)
      return
    }
    const element = scrollerRef.current
    if (element === null) return
    setScroller(element)
    // TanStack's scroll-margin recipe, simplified for the sidebar: the matrix
    // block is the scroller's FIRST content (the search field and the empty
    // states never sit inside the scroll region), so the block's offset is
    // just the scroll already applied. Resolved from the scroller alone —
    // the block element mounts only AFTER the virtualiser activates, so
    // reading the block here would deadlock the first activation.
    const measure = (): void => {
      setScrollMargin(element.scrollTop)
    }
    measure()
    // Content changes or a column resize shift the block's offset.
    const observer = new ResizeObserver(() => {
      measure()
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
    }
  }, [enabled, count, rowCount, scrollerRef])
  const virtualiser = useVirtualizer<HTMLElement, Element>({
    count,
    overscan: SIDEBAR_ROW_OVERSCAN,
    estimateSize,
    getScrollElement: () => scroller,
    initialOffset: () => scroller?.scrollTop ?? 0,
    scrollMargin,
    getItemKey,
    enabled,
  })
  if (!enabled || scroller === null) {
    return { virtualiser: null, rowsHeightPx: 0, scrollMarginPx: 0 }
  }
  return {
    virtualiser,
    rowsHeightPx: Math.max(virtualiser.getTotalSize(), 0),
    scrollMarginPx: scrollMargin,
  }
}
