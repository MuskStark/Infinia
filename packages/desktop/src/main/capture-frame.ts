import { IpcError, type CaptureFrameRegion, type CaptureFrameResponse } from '../ipc-contracts.js'

// One frame of the primary display for the qrsync App (specs/qrsync R11,
// 2026-12-22 revision): the Electron types never reach this module — the
// capturer, the display id, the physical pixel size and the normalized region
// enter through these structural ports, so the on-demand plan (E16a), the
// native crop and the JPEG answer are unit-testable without Electron. The
// answer is raw JPEG bytes — binary crosses IPC as structured clone, so there
// is no base64 and no data URL anywhere on this path.

/** The answered frame is at most this many pixels of width (R11). */
export const CAPTURE_MAX_WIDTH = 1280

/** JPEG quality of the answered frame (high enough for QR decoding, still small). */
export const CAPTURE_JPEG_QUALITY = 80

/** The slice of Electron's `nativeImage` the module touches. */
export interface ImageLike {
  isEmpty(): boolean
  getSize(): { width: number; height: number }
  /** Native crop of a pixel rect (Electron `nativeImage.crop`). */
  crop(rect: { x: number; y: number; width: number; height: number }): ImageLike
  resize(options: { width?: number }): ImageLike
  toJPEG(quality?: number): Uint8Array
}

/** The slice of a `DesktopCapturerSource` the module touches. */
export interface CaptureSourceLike {
  readonly displayId: string | undefined
  readonly thumbnail: ImageLike
}

/** The slice of Electron's `desktopCapturer` the module touches. */
export interface ScreenCapturerLike {
  getSources(options: {
    types: ['screen']
    thumbnailSize: { width: number; height: number }
  }): Promise<CaptureSourceLike[]>
}

/** A pixel rectangle. */
export interface PixelRect {
  x: number
  y: number
  width: number
  height: number
}

/** A rectangle in global logical screen points (`BrowserWindow.getBounds()`, `Display.bounds`). */
export interface LogicalRect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * The occlusion verdict (specs/qrsync R11, E16e): does the main window's
 * rectangle overlap the selected region on the primary display? Both inputs
 * are converted to the same logical space first — the region is normalized to
 * the display and the window rect is translated by the display `bounds`
 * origin, so a window that lives entirely on another display never occludes.
 * Touching borders do not count as intersection.
 */
export function isRegionOccluded(
  windowBounds: LogicalRect | null,
  displayBounds: LogicalRect,
  region: CaptureFrameRegion | null,
): boolean {
  if (windowBounds === null) return false
  const windowRect = {
    x: windowBounds.x - displayBounds.x,
    y: windowBounds.y - displayBounds.y,
    width: windowBounds.width,
    height: windowBounds.height,
  }
  // No region = the whole display is the target (R11); otherwise the
  // normalized region maps onto the display's logical size.
  const target =
    region === null
      ? { x: 0, y: 0, width: displayBounds.width, height: displayBounds.height }
      : {
          x: region.x * displayBounds.width,
          y: region.y * displayBounds.height,
          width: region.w * displayBounds.width,
          height: region.h * displayBounds.height,
        }
  return (
    windowRect.x < target.x + target.width &&
    target.x < windowRect.x + windowRect.width &&
    windowRect.y < target.y + target.height &&
    target.y < windowRect.y + windowRect.height
  )
}

/** What the capturer is asked for and what is later cropped out of the grab. */
export interface CapturePlan {
  /** The `thumbnailSize` to request from the capturer (always the whole display). */
  thumbnailSize: { width: number; height: number }
  /** Pixel rect to crop out of the captured thumbnail; null = answer whole frame. */
  cropRect: PixelRect | null
}

/** Pixel rect (rounded, never collapsed to zero) for a normalized region against `size`. */
function pixelRectOf(size: { width: number; height: number }, region: CaptureFrameRegion): PixelRect {
  return {
    x: Math.round(region.x * size.width),
    y: Math.round(region.y * size.height),
    width: Math.max(1, Math.round(region.w * size.width)),
    height: Math.max(1, Math.round(region.h * size.height)),
  }
}

/**
 * The on-demand capture plan (R11, E16a): the whole display is grabbed at
 * `min(physicalWidth, ceil(1280 / region.w))` px wide when a region is given
 * (narrow regions are grabbed sharper so the crop stays decodable) and at
 * `min(physicalWidth, 1280)` px wide otherwise; the grab height keeps the
 * display aspect ratio. The region's pixel rect is derived from the physical
 * size — {@link capturePrimaryFrame} re-derives it against the size that was
 * actually captured before cropping.
 */
export function capturePlan(
  displayPx: { width: number; height: number },
  region?: CaptureFrameRegion,
): CapturePlan {
  const width = Math.max(1, displayPx.width)
  const height = Math.max(1, displayPx.height)
  const grabWidth =
    region === undefined
      ? Math.min(width, CAPTURE_MAX_WIDTH)
      : Math.min(width, Math.ceil(CAPTURE_MAX_WIDTH / region.w))
  return {
    thumbnailSize: { width: grabWidth, height: Math.max(1, Math.round((height * grabWidth) / width)) },
    cropRect: region === undefined ? null : pixelRectOf({ width, height }, region),
  }
}

export interface CaptureFrameDeps {
  readonly capturer: ScreenCapturerLike
  /** The primary display's id, as it appears on a source (`displayId`). */
  readonly primaryDisplayId: () => string | null
  /** The primary display's physical pixel size (logical size × scale factor). */
  readonly physicalDisplaySize: () => { width: number; height: number }
  /** Normalized region to answer instead of the whole frame (R11). */
  readonly region?: CaptureFrameRegion
  /**
   * The occlusion inputs (R11, E16e): the main window's global logical bounds
   * (null when there is no live window) and the primary display's logical
   * `bounds`. Absent (tests, the region picker's own grab) answers
   * `occluded: false`.
   */
  readonly occlusion?: {
    windowBounds: LogicalRect | null
    displayBounds: LogicalRect
  }
}

/**
 * Grabs one frame of the primary display: `desktopCapturer.getSources` with
 * screen sources only at the resolution {@link capturePlan} asks for, the
 * source whose display id matches the primary display (first source as the
 * fallback), the requested region cropped out natively before any resize,
 * downscaled to ≤ {@link CAPTURE_MAX_WIDTH} px wide (aspect ratio kept) and
 * answered as `{ jpeg, width, height, occluded }` with raw JPEG bytes —
 * `occluded` from {@link isRegionOccluded} when the caller supplies the
 * window/display rectangles. An empty thumbnail — what macOS returns when the
 * Screen Recording permission is not granted — and a source-less answer both
 * raise the structured `CAPTURE_FAILED` error.
 */
export async function capturePrimaryFrame(deps: CaptureFrameDeps): Promise<CaptureFrameResponse> {
  const plan = capturePlan(deps.physicalDisplaySize(), deps.region)
  let sources: CaptureSourceLike[]
  try {
    sources = await deps.capturer.getSources({ types: ['screen'], thumbnailSize: plan.thumbnailSize })
  } catch (error) {
    if (error instanceof IpcError) throw error
    throw new IpcError('CAPTURE_FAILED', `screen capture failed: ${error instanceof Error ? error.message : String(error)}`)
  }
  const primaryId = deps.primaryDisplayId()
  const source = sources.find((candidate) => candidate.displayId !== undefined && candidate.displayId === primaryId) ?? sources[0]
  if (source === undefined) {
    throw new IpcError('CAPTURE_FAILED', 'screen capture failed: no screen source was available')
  }
  const captured = source.thumbnail
  if (captured.isEmpty()) {
    throw new IpcError(
      'CAPTURE_FAILED',
      'screen capture returned an empty image — grant the host app Screen Recording permission in macOS System Settings',
    )
  }
  // The region maps onto the size that was actually captured (the capturer
  // may have answered a source at a different size than requested), and is
  // cropped natively before any resize (R11).
  const cropped =
    deps.region === undefined ? captured : captured.crop(pixelRectOf(captured.getSize(), deps.region))
  const croppedSize = cropped.getSize()
  const image = croppedSize.width > CAPTURE_MAX_WIDTH ? cropped.resize({ width: CAPTURE_MAX_WIDTH }) : cropped
  const size = image.getSize()
  const occluded =
    deps.occlusion === undefined
      ? false
      : isRegionOccluded(deps.occlusion.windowBounds, deps.occlusion.displayBounds, deps.region ?? null)
  return { jpeg: image.toJPEG(CAPTURE_JPEG_QUALITY), width: size.width, height: size.height, occluded }
}
