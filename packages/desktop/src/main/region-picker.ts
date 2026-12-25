import { IpcError, type CaptureFrameRegion } from '../ipc-contracts.js'

import type { LogicalRect } from './capture-frame.js'
import { overlayPageUrl } from './region-picker-overlay.js'

// The qrsync region picker (specs/qrsync R11, 2026-12-22 revision, E16f):
// hide the main window → wait for the compositor → grab one full frame of the
// primary display → show a transparent always-on-top overlay that letterboxes
// the frame and lets the user drag a rectangle → resolve the normalized
// region (or null on cancel) exactly once → close the overlay and restore the
// main window, in every path including failures. No Electron type reaches
// this module: the window handles, the display bounds, the frame grab, the
// wait and the overlay report channel all enter through these structural
// ports, so the order, the restore-on-failure paths and the drag math are
// unit-testable without Electron.

/** Settle time between hiding the main window and the grab (compositor). */
export const DEFAULT_COMPOSITOR_DELAY_MS = 150

/** The default compositor wait — a plain timer promise (injectable for tests). */
export const compositorWait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/** A drag below this fraction of the frame's width OR height cancels (E16f). */
export const MIN_DRAG_FRACTION = 0.02

/** The main-window slice the picker needs (hide first, restore last). */
export interface MainWindowHandleLike {
  hide(): void
  show(): void
  focus(): void
  isDestroyed(): boolean
}

/** The overlay webContents slice the picker hands to the listener binder. */
export interface OverlayWebContentsLike {
  readonly id: number
}

/** The overlay window slice the picker drives. */
export interface OverlayWindowLike {
  setBounds(bounds: LogicalRect): void
  show(): void
  loadURL(url: string): Promise<void>
  close(): void
  isDestroyed(): boolean
  /** The window was destroyed by another path — resolves the picker with null. */
  onClosed(handler: () => void): void
  /** The overlay renderer died without closing the window — the wiring closes it. */
  onRenderCrashed(handler: () => void): void
  readonly webContents: OverlayWebContentsLike
}

/** The `ipcMain` slice the overlay report channel is bound on. */
export interface RegionIpcEventLike {
  sender: unknown
}

export interface RegionIpcLike {
  on(channel: string, handler: (event: RegionIpcEventLike, payload: unknown) => void): void
  removeListener(channel: string, handler: (event: RegionIpcEventLike, payload: unknown) => void): void
}

export interface RegionPickerDeps {
  /** The main window: hidden first, restored (show + focus) in every path. */
  readonly mainWindow: MainWindowHandleLike
  /** The primary display's logical bounds — the overlay covers exactly this. */
  readonly displayBounds: () => LogicalRect
  /** One full-frame grab of the primary display (no region); may reject. */
  readonly captureFrame: () => Promise<{ jpeg: Uint8Array }>
  /** Creates the hidden overlay window (transparency, always-on-top, sandbox). */
  readonly createOverlay: () => OverlayWindowLike
  /**
   * Binds the overlay report channel to this overlay's webContents: only
   * events whose sender is the overlay reach the handler. Returns the unbind.
   */
  readonly listenForRegion: (
    sender: OverlayWebContentsLike,
    handler: (payload: unknown) => void,
  ) => () => void
  /** Injectable wait (compositor settle); defaults to {@link compositorWait}. */
  readonly delay?: (ms: number) => Promise<void>
  /** Settle time between hiding the main window and the grab. */
  readonly compositorDelayMs?: number
  /** Frame JPEG → data URL for the overlay's `<img src>`; defaults to base64. */
  readonly frameDataUrl?: (jpeg: Uint8Array) => string
  /** Self-contained overlay page URL; defaults to the `data:text/html` page. */
  readonly overlayPageUrl?: (frameDataUrl: string) => string
}

interface Deferred<T> {
  promise: Promise<T>
  settle(value: T): void
}

/** A promise settled by whichever path lands first — later settles are no-ops. */
function createOnceSource<T>(): Deferred<T> {
  let done = false
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return {
    promise,
    settle: (value) => {
      if (done) return
      done = true
      resolve(value)
    },
  }
}

/**
 * E16g: `hide-for-capture` — hide the main window (true) or restore and
 * focus it (false). No-op when there is no live window.
 */
export function setMainWindowHidden(window: MainWindowHandleLike | null, hidden: boolean): void {
  if (window === null || window.isDestroyed()) return
  if (hidden) {
    window.hide()
    return
  }
  window.show()
  window.focus()
}

/**
 * Binds the overlay report channel so that only events from the overlay's own
 * webContents reach the handler — any other sender (another window, another
 * frame, a compromised renderer) is ignored (R11 hardening).
 */
export function overlayRegionListener(
  ipc: RegionIpcLike,
  channel: string,
  sender: unknown,
  handler: (payload: unknown) => void,
): () => void {
  const listener = (event: RegionIpcEventLike, payload: unknown): void => {
    if (event.sender !== sender) return
    handler(payload)
  }
  ipc.on(channel, listener)
  return () => {
    ipc.removeListener(channel, listener)
  }
}

export interface PointLike {
  x: number
  y: number
}

export interface FrameBoxLike {
  x: number
  y: number
  width: number
  height: number
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function finitePoint(value: unknown): value is PointLike {
  const point = value as PointLike
  return (
    typeof point === 'object' &&
    point !== null &&
    typeof point.x === 'number' &&
    typeof point.y === 'number' &&
    Number.isFinite(point.x) &&
    Number.isFinite(point.y)
  )
}

function finiteFrameBox(value: unknown): value is FrameBoxLike {
  const box = value as FrameBoxLike
  return (
    finitePoint(box) &&
    typeof box.width === 'number' &&
    typeof box.height === 'number' &&
    Number.isFinite(box.width) &&
    Number.isFinite(box.height) &&
    box.width > 0 &&
    box.height > 0
  )
}

/**
 * The drag math (E16f): two drag corners (any corner order) over the
 * letterboxed frame's on-screen box → the normalized region. Drags below
 * {@link MIN_DRAG_FRACTION} of the frame's width or height cancel; the result
 * is clamped into the frame and never collapses to a zero-sized region.
 */
export function regionFromDrag(
  frame: FrameBoxLike,
  start: PointLike,
  end: PointLike,
): CaptureFrameRegion | null {
  if (!finiteFrameBox(frame) || !finitePoint(start) || !finitePoint(end)) return null
  const x0 = (Math.min(start.x, end.x) - frame.x) / frame.width
  const y0 = (Math.min(start.y, end.y) - frame.y) / frame.height
  const x1 = (Math.max(start.x, end.x) - frame.x) / frame.width
  const y1 = (Math.max(start.y, end.y) - frame.y) / frame.height
  // The threshold is judged against the raw drag span (before clamping), as a
  // fraction of the frame that the user actually saw.
  if (x1 - x0 < MIN_DRAG_FRACTION || y1 - y0 < MIN_DRAG_FRACTION) return null
  const left = clamp01(x0)
  const top = clamp01(y0)
  const right = clamp01(x1)
  const bottom = clamp01(y1)
  const w = right - left
  const h = bottom - top
  if (w <= 0 || h <= 0) return null
  return { x: left, y: top, w, h }
}

/**
 * Validates and maps one report from the overlay page: a `{frame, start,
 * end}` drag (any corner order) resolves the region; a null payload (Esc /
 * cancel) or anything malformed resolves null.
 */
export function regionFromOverlayMessage(payload: unknown): CaptureFrameRegion | null {
  if (typeof payload !== 'object' || payload === null) return null
  const report = payload as { frame?: unknown; start?: unknown; end?: unknown }
  if (!finiteFrameBox(report.frame)) return null
  if (!finitePoint(report.start) || !finitePoint(report.end)) return null
  return regionFromDrag(report.frame, report.start, report.end)
}

/** The frame JPEG as a `data:image/jpeg` URL for the overlay's `<img src>`. */
export function jpegDataUrl(jpeg: Uint8Array): string {
  return `data:image/jpeg;base64,${Buffer.from(jpeg).toString('base64')}`
}

/**
 * Runs one region-pick (R11, E16f) and answers the normalized region, or null
 * when the user cancelled. The main window is hidden before the grab and
 * restored (show + focus) after every outcome: a region, a cancel, a failed
 * grab, a failed overlay load, a crashed renderer or an externally closed
 * overlay. The picker resolves exactly once — a late second drag report after
 * the window closed is ignored.
 */
export async function pickRegion(deps: RegionPickerDeps): Promise<CaptureFrameRegion | null> {
  const toDataUrl = deps.frameDataUrl ?? jpegDataUrl
  const toPageUrl = deps.overlayPageUrl ?? overlayPageUrl
  const delay = deps.delay ?? compositorWait
  setMainWindowHidden(deps.mainWindow, true)
  let overlay: OverlayWindowLike | null = null
  let unlisten: (() => void) | null = null
  try {
    await delay(deps.compositorDelayMs ?? DEFAULT_COMPOSITOR_DELAY_MS)
    const frame = await deps.captureFrame()
    overlay = deps.createOverlay()
    const settled = createOnceSource<CaptureFrameRegion | null>()
    unlisten = deps.listenForRegion(overlay.webContents, (payload) => {
      settled.settle(regionFromOverlayMessage(payload))
    })
    // Any other path that destroys the overlay (a crash the wiring closed, an
    // external close) answers null instead of hanging forever.
    overlay.onClosed(() => settled.settle(null))
    overlay.onRenderCrashed(() => {
      if (overlay !== null && !overlay.isDestroyed()) overlay.close()
    })
    overlay.setBounds(deps.displayBounds())
    overlay.show()
    await overlay.loadURL(toPageUrl(toDataUrl(frame.jpeg)))
    return await settled.promise
  } catch (error) {
    if (error instanceof IpcError) throw error
    throw new IpcError(
      'CAPTURE_FAILED',
      `region selection failed: ${error instanceof Error ? error.message : String(error)}`,
    )
  } finally {
    unlisten?.()
    if (overlay !== null && !overlay.isDestroyed()) overlay.close()
    setMainWindowHidden(deps.mainWindow, false)
  }
}
