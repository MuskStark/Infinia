// Zoom store (U2 appearance, specs/web/SPEC.md R71; mechanism switched by
// U19 / R119 to Cherry Studio's own): the 缩放 row drives the window zoom
// factor. On the desktop shell the factor is owned by the MAIN process
// (`platform:adjustZoom` → webContents.setZoomFactor, applied at window
// creation and re-applied on the events where Electron drops it) and the
// renderer never paints CSS zoom — CSS zoom is what broke viewport-unit
// layouts (the U18 known limitation). Contract mirrors Cherry's
// app.adjust_zoom IPC (src/main/utils/zoom.ts + the AppearanceSettings
// read-back with delta 0): 0.1 steps, clamped to 0.5–2.0, reset to 1.
// In a plain browser there is no main process: the fallback keeps the CSS
// `zoom` on the document root and, because Chromium resolves viewport units
// against the UNzoomed viewport, also writes `--app-zoom` so the shells'
// `.app-vh` heights divide by the factor and still fill exactly one
// viewport (R118). Persisted to localStorage under `infinia.zoom` for the
// browser host (the desktop host persists in the main process's
// userData/zoom.json and the renderer syncs its display from it).
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

import { getDesktopBridge } from '../platform/desktopBridge.js'

export const ZOOM_STORAGE_KEY = 'infinia.zoom'
export const ZOOM_MIN = 0.5
export const ZOOM_MAX = 2
export const ZOOM_STEP = 0.1
export const ZOOM_DEFAULT = 1

interface ZoomState {
  zoom: number
  setZoom(zoom: number): void
}

/**
 * Paints the factor onto the host. Desktop (a bridge with `adjustZoom` —
 * specs/desktop R27 lets a stale preload lack it, and then the CSS fallback
 * applies): clear any CSS zoom override — scaling is the window zoom factor,
 * and a CSS zoom would double-scale. The browser fallback writes `zoom` and
 * `--app-zoom` (the default clears both).
 */
export function applyZoom(zoom: number): void {
  const root = document.documentElement
  if (getDesktopBridge()?.adjustZoom !== undefined) {
    root.style.removeProperty('zoom')
    root.style.removeProperty('--app-zoom')
    return
  }
  if (zoom === ZOOM_DEFAULT) {
    root.style.removeProperty('zoom')
    root.style.removeProperty('--app-zoom')
  } else {
    root.style.setProperty('zoom', String(zoom))
    root.style.setProperty('--app-zoom', String(zoom))
  }
}

export const useZoomStore = create<ZoomState>()(
  persist(
    (set) => ({
      zoom: ZOOM_DEFAULT,
      setZoom: (zoom) => {
        applyZoom(zoom)
        set({ zoom })
      },
    }),
    { name: ZOOM_STORAGE_KEY },
  ),
)

/**
 * Steps the zoom by `delta` (or resets when `reset`), clamped to
 * [ZOOM_MIN, ZOOM_MAX]; returns the effective factor like the upstream IPC.
 * On the desktop bridge the main process is the authority: the intent is
 * relayed, the returned effective factor is adopted, and the returned value
 * is only readable after the answer arrives (the synchronous return stays
 * the local value, exactly like the optimistic display in Cherry's
 * AppearanceSettings row).
 */
export function adjustZoom(delta: number, reset = false): number {
  const bridge = getDesktopBridge()
  if (bridge?.adjustZoom !== undefined) {
    void bridge
      .adjustZoom(delta, reset)
      .then((factor) => {
        useZoomStore.getState().setZoom(factor)
      })
      .catch(() => {
        // A failed relay keeps the current factor; the row shows the store.
      })
    return useZoomStore.getState().zoom
  }
  const current = useZoomStore.getState().zoom
  if (reset) {
    useZoomStore.getState().setZoom(ZOOM_DEFAULT)
    return ZOOM_DEFAULT
  }
  if (delta === 0) return current
  const next = Number((current + delta).toFixed(1))
  if (next < ZOOM_MIN || next > ZOOM_MAX) return current
  useZoomStore.getState().setZoom(next)
  return next
}

/**
 * Applies the stored factor at boot and keeps the document in sync. With the
 * desktop bridge, boot application is the main process's job (window
 * creation) — the renderer only syncs its display from the main process
 * (Cherry's `updateCurrentZoom` reads the factor with delta 0), so a stale
 * localStorage value can never fight the window's real scale.
 */
export function initZoom(): () => void {
  const bridge = getDesktopBridge()
  if (bridge?.adjustZoom !== undefined) {
    void bridge
      .adjustZoom(0)
      .then((factor) => {
        useZoomStore.getState().setZoom(factor)
      })
      .catch(() => {})
    return () => {}
  }
  applyZoom(useZoomStore.getState().zoom)
  return useZoomStore.subscribe((state) => applyZoom(state.zoom))
}
