/*
 * Workspace panel width handling (card F2.15).
 *
 * Adapts the drag-resize approach already ported and recorded in
 * third_party/port-manifest.json (Cherry Studio
 * src/renderer/components/Sidebar/useSidebarResize.ts + constants.ts →
 * packages/web/src/sidebar/width.ts, AGPL-3.0, commit
 * d8130a121a27e6cab56139b4d9b5ea42b7b25cca). Further modified by Infinia,
 * 2026: the workspace panel docks on the RIGHT edge of the chat page
 * (the ui-v1 mockup (archived outside the repository) `.split` — grid-template-columns: 1fr 380px),
 * so the width follows the pointer measured from the container's right
 * edge; the constants, storage key and clamp band are the panel's own.
 */
import { useCallback, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'

export const WORKSPACE_PANEL_WIDTH_STORAGE_KEY = 'infinia.workspacePanel.width'

/** Default width; card U4 (R84) caps the details card at the reference's
 *  narrow right-panel proportion (was the 380px column of screens.css). */
export const DEFAULT_WORKSPACE_PANEL_WIDTH = 240
export const MIN_WORKSPACE_PANEL_WIDTH = 200
export const MAX_WORKSPACE_PANEL_WIDTH = 480

export function clampWorkspacePanelWidth(width: number): number {
  return Math.min(MAX_WORKSPACE_PANEL_WIDTH, Math.max(MIN_WORKSPACE_PANEL_WIDTH, Math.round(width)))
}

/** localStorage read that never throws and falls back to the default. */
export function readStoredPanelWidth(): number {
  try {
    const stored = localStorage.getItem(WORKSPACE_PANEL_WIDTH_STORAGE_KEY)
    const parsed = stored === null ? Number.NaN : Number(stored)
    return Number.isFinite(parsed) ? clampWorkspacePanelWidth(parsed) : DEFAULT_WORKSPACE_PANEL_WIDTH
  } catch {
    return DEFAULT_WORKSPACE_PANEL_WIDTH
  }
}

function writeStoredPanelWidth(width: number): void {
  try {
    localStorage.setItem(WORKSPACE_PANEL_WIDTH_STORAGE_KEY, String(clampWorkspacePanelWidth(width)))
  } catch {
    // Storage unavailable (private mode etc.): the choice stays session-local.
  }
}

export interface PanelWidthHandle {
  width: number
  /** Attach to the resize handle at the panel's left edge. */
  startResize: (event: ReactPointerEvent<HTMLElement>) => void
}

/**
 * Width state seeded from localStorage; dragging follows the primary pointer
 * via window listeners (no pointer capture, so tests and browsers agree) and
 * only the released width is persisted — intermediate values stay
 * session-local, mirroring the sidebar's commit-on-drag-end contract.
 */
export function useWorkspacePanelWidth(): PanelWidthHandle {
  const [width, setWidth] = useState(readStoredPanelWidth)
  const latestWidthRef = useRef(width)

  const startResize = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    // The handle sits inside the panel, so its parent is the panel itself;
    // the dragged width is the distance from the container's right edge.
    const containerRight = event.currentTarget.parentElement?.getBoundingClientRect().right ?? 0
    latestWidthRef.current = 0
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    const onMove = (move: PointerEvent) => {
      latestWidthRef.current = clampWorkspacePanelWidth(containerRight - move.clientX)
      setWidth(latestWidthRef.current)
    }
    const finish = () => {
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      if (latestWidthRef.current > 0) writeStoredPanelWidth(latestWidthRef.current)
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
  }, [])

  return { width, startResize }
}
