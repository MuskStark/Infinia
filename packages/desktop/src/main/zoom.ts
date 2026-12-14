import { readFileSync, writeFileSync } from 'node:fs'

// Window zoom factor control (card U19, specs/desktop R25). Ported from
// Cherry Studio's `src/main/utils/zoom.ts` handleZoomFactor and the zoom
// re-application workarounds of its MainWindowService (AGPL-3.0 — see
// third_party/port-manifest.json); MODIFIED: preference-service access is
// replaced by an injected `ZoomStorePort`, the Electron-specific pieces by
// minimal structural ports so the core is unit-testable without Electron.
//
// The factor lives in the MAIN process (persisted to userData/zoom.json) and
// is painted onto every window's webContents via setZoomFactor — never as
// renderer CSS zoom, which is what breaks viewport-unit layouts. The renderer
// only relays intents through `platform:adjustZoom` and displays the factor
// the main process answers with.

export const ZOOM_MIN = 0.5
export const ZOOM_MAX = 2.0
export const ZOOM_DEFAULT = 1

/** Persistence port: the main process keeps exactly one current factor. */
export interface ZoomStorePort {
  read(): number
  write(factor: number): void
}

/** The slice of a BrowserWindow's webContents the control touches. */
export interface ZoomTarget {
  webContents: { setZoomFactor(factor: number): void }
}

/**
 * Any persisted factor degenerates to the default: non-finite numbers,
 * non-numbers and out-of-range values (corrupt or foreign zoom.json) must
 * never pin the window to a broken scale.
 */
export function normalizeZoomFactor(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return ZOOM_DEFAULT
  if (raw < ZOOM_MIN) return ZOOM_MIN
  if (raw > ZOOM_MAX) return ZOOM_MAX
  return raw
}

export interface ZoomControl {
  /** The current factor (normalized read). */
  current(): number
  /** Paints the stored factor onto one window (used at window creation). */
  applyTo(window: ZoomTarget): void
  /**
   * Cherry's handleZoomFactor: reset → 1 on every window; delta 0 → a pure
   * read; otherwise `Number((current + delta).toFixed(1))` clamped to
   * [0.5, 2.0], applied to every window and persisted. Returns the effective
   * factor, which is the IPC answer.
   */
  adjust(input: { delta: number; reset?: boolean | undefined }, windows: readonly ZoomTarget[]): number
}

export function createZoomControl({ store }: { store: ZoomStorePort }): ZoomControl {
  return {
    current: () => normalizeZoomFactor(store.read()),
    applyTo: (window) => {
      window.webContents.setZoomFactor(normalizeZoomFactor(store.read()))
    },
    adjust: (input, windows) => {
      if (input.reset === true) {
        store.write(ZOOM_DEFAULT)
        for (const window of windows) window.webContents.setZoomFactor(ZOOM_DEFAULT)
        return ZOOM_DEFAULT
      }
      if (input.delta === 0) return normalizeZoomFactor(store.read())
      const next = Number((normalizeZoomFactor(store.read()) + input.delta).toFixed(1))
      if (next < ZOOM_MIN || next > ZOOM_MAX) return normalizeZoomFactor(store.read())
      store.write(next)
      for (const window of windows) window.webContents.setZoomFactor(next)
      return next
    },
  }
}

/**
 * JSON-file persistence in the userData directory (`{ zoomFactor }`). Both
 * directions are synchronous: the read must answer before the first window
 * exists, and a synchronous write cannot be lost to a fast quit (an async
 * write of a ~30-byte file buys nothing). A failing write keeps the
 * in-memory factor for the session instead of failing the user action.
 */
export function createFileZoomStore(filePath: string): ZoomStorePort {
  let cached: number | null = null
  return {
    read: () => {
      if (cached !== null) return cached
      let raw: unknown = null
      try {
        raw = JSON.parse(readFileSync(filePath, 'utf8')) as { zoomFactor?: unknown }
      } catch {
        raw = null
      }
      cached = normalizeZoomFactor(
        typeof raw === 'object' && raw !== null ? (raw as { zoomFactor?: unknown }).zoomFactor : null,
      )
      return cached
    },
    write: (factor) => {
      cached = normalizeZoomFactor(factor)
      try {
        writeFileSync(filePath, `${JSON.stringify({ zoomFactor: cached })}\n`, 'utf8')
      } catch {
        // Best effort: persistence failures surface on the next boot as the
        // default factor, never as a user-visible error.
      }
    },
  }
}

/**
 * The window event slice attachZoomReapply registers on. Handlers receive no
 * arguments (the factor is re-read lazily per event).
 */
export interface ZoomReapplyWindow {
  webContents: { setZoomFactor(factor: number): void }
  on(event: string, handler: () => void): void
}

/**
 * Electron resets a window's zoom factor to a cached value on resize and on
 * in-page navigation (electron#10572) — Cherry re-applies the user factor on
 * `will-resize`, `restore`, `did-navigate-in-page` and, on Linux where
 * `will-resize` never fires, `resize`. Without this, maximizing the window
 * or switching routes visibly snapped the page back to 100%.
 */
export function attachZoomReapply(
  window: ZoomReapplyWindow,
  getFactor: () => number,
  { linux = false }: { linux?: boolean } = {},
): void {
  const reapply = (): void => {
    window.webContents.setZoomFactor(getFactor())
  }
  window.on('will-resize', reapply)
  window.on('restore', reapply)
  window.on('did-navigate-in-page', reapply)
  if (linux) window.on('resize', reapply)
}
