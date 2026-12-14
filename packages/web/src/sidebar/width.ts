/*
 * Session list bar width handling (card F1.3).
 *
 * Ported from Cherry Studio (AGPL-3.0), main@d8130a121a27e6cab56139b4d9b5ea42b7b25cca:
 *   - src/renderer/components/Sidebar/constants.ts — the width constants and
 *     the clamp/normalize helpers (here simplified to min/max for a single
 *     expanded layout, since the icon-band layout was not ported).
 *   - src/renderer/components/Sidebar/useSidebarResize.ts — the drag-resize
 *     math: width follows the pointer minus the container's left edge, body
 *     cursor and text selection are locked while dragging, and the final
 *     value is committed on pointer release.
 * Modified by Infinia, 2026: mouse events became native pointer events with
 * no drag library; the window-chrome thresholds and preview bands were
 * dropped; the committed width persists to localStorage instead of a parent
 * store.
 * Modified again (card U4, specs/web R82): the width lives in a module store
 * so the title band's「工作」slot (R80) and the column body read ONE source —
 * the band must track the column while the pointer drags. The default
 * mirrors Cherry's lg `--topic-list-width` (210px), revised by card R9.3
 * (specs/web R127 ④) to Cherry's ui.chat.sidebar.width default (275px).
 * Modified again (card U14, specs/web R106): the sidebar can no longer
 * collapse — the old `infinia.sidebar.collapsed` persistence and its
 * read/write helpers are gone; a stale payload in localStorage is read by
 * nothing and stays untouched. Resizing is independent of the removed
 * collapse and keeps the R82 contract.
 */
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'

export const SIDEBAR_WIDTH_STORAGE_KEY = 'infinia.sidebar.width'

/** Expanded default; Cherry's ui.chat.sidebar.width default (R82, R127 ④). */
export const DEFAULT_SIDEBAR_WIDTH = 275
export const MIN_SIDEBAR_WIDTH = 200
export const MAX_SIDEBAR_WIDTH = 360

export function clampSidebarWidth(width: number): number {
  return Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, Math.round(width)))
}

/** localStorage read that never throws and falls back to the default. */
export function readStoredSidebarWidth(): number {
  try {
    const stored = localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY)
    const parsed = stored === null ? Number.NaN : Number(stored)
    return Number.isFinite(parsed) ? clampSidebarWidth(parsed) : DEFAULT_SIDEBAR_WIDTH
  } catch {
    return DEFAULT_SIDEBAR_WIDTH
  }
}

export function writeStoredSidebarWidth(width: number): void {
  try {
    localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(clampSidebarWidth(width)))
  } catch {
    // Storage unavailable (private mode etc.): the choice stays session-local.
  }
}

// ─── Shared width store (R82): one source for the column and the title band ──

const widthListeners = new Set<() => void>()
let sidebarWidth = readStoredSidebarWidth()

function notifyWidth(): void {
  for (const listener of widthListeners) listener()
}

/** The persisted width as an observable store (column body + title band). */
export const sidebarWidthStore = {
  getWidth(): number {
    return sidebarWidth
  },
  setWidth(next: number): void {
    const clamped = clampSidebarWidth(next)
    if (clamped === sidebarWidth) return
    sidebarWidth = clamped
    notifyWidth()
  },
  subscribe(listener: () => void): () => void {
    widthListeners.add(listener)
    return () => {
      widthListeners.delete(listener)
    }
  },
}

/** Test isolation: re-seeds the store from localStorage (tests clear it). */
export function resetSidebarWidthStoreForTests(): void {
  sidebarWidth = readStoredSidebarWidth()
  notifyWidth()
}

export interface SidebarWidthHandle {
  width: number
  /** Attach to the resize handle at the panel's right edge. */
  startResize: (event: ReactPointerEvent<HTMLElement>) => void
}

/**
 * Width state from the shared store; dragging follows the primary pointer
 * via window listeners (no pointer capture, so tests and browsers agree),
 * and the released width is persisted — intermediate values stay
 * session-local, mirroring the upstream commit-on-drag-end contract. The
 * store updates live during the drag so the title band's「工作」slot (R80)
 * tracks the column frame by frame.
 */
export function useSidebarWidth(): SidebarWidthHandle {
  const width = useSyncExternalStore(
    useCallback((listener: () => void) => sidebarWidthStore.subscribe(listener), []),
    sidebarWidthStore.getWidth,
  )
  const latestWidthRef = useRef(0)
  // Re-seed from localStorage on every mount: the store is module state, but
  // the persisted value may have been written by another surface (or a test)
  // since the module loaded — the old useState(readStoredSidebarWidth)
  // behaviour re-read per mount and the band must not drift from the column.
  useEffect(() => {
    sidebarWidthStore.setWidth(readStoredSidebarWidth())
  }, [])

  const startResize = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    const containerLeft = event.currentTarget.parentElement?.getBoundingClientRect().left ?? 0
    latestWidthRef.current = 0
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    const onMove = (move: PointerEvent) => {
      latestWidthRef.current = clampSidebarWidth(move.clientX - containerLeft)
      sidebarWidthStore.setWidth(latestWidthRef.current)
    }
    const finish = () => {
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      if (latestWidthRef.current > 0) writeStoredSidebarWidth(latestWidthRef.current)
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
  }, [])

  return { width, startResize }
}
