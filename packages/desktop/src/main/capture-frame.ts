import { IpcError, type CaptureFrameResponse } from '../ipc-contracts.js'

// One full-screen frame for the qrsync App (specs/qrsync R11, S-07 R30b): the
// Electron types never reach this module — the capturer and the display id
// enter through these structural ports, so the selection, the downscale and
// the JPEG answer are unit-testable without Electron.

/** The frame answers at most this many pixels of width (card: ≤ 1280 px). */
export const CAPTURE_MAX_WIDTH = 1280

/** JPEG quality of the answered frame (high enough for QR decoding, still small). */
export const CAPTURE_JPEG_QUALITY = 80

/** The slice of Electron's `nativeImage` the module touches. */
export interface ImageLike {
  isEmpty(): boolean
  getSize(): { width: number; height: number }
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
  getSources(options: { types: ['screen'] }): Promise<CaptureSourceLike[]>
}

export interface CaptureFrameDeps {
  readonly capturer: ScreenCapturerLike
  /** The primary display's id, as it appears on a source (`displayId`). */
  readonly primaryDisplayId: () => string | null
}

function toDataUrl(bytes: Uint8Array): string {
  let binary = ''
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000))
  }
  return `data:image/jpeg;base64,${btoa(binary)}`
}

/**
 * Grabs one frame of the primary display: `desktopCapturer.getSources` with
 * screen sources only, the source whose display id matches the primary
 * display (first source as the fallback), downscaled to ≤
 * {@link CAPTURE_MAX_WIDTH} px wide (aspect ratio kept) and answered as
 * `{ jpeg, width, height }`. An empty thumbnail — what macOS returns when the
 * Screen Recording permission is not granted — and a source-less answer both
 * raise the structured `CAPTURE_FAILED` error.
 */
export async function capturePrimaryFrame(deps: CaptureFrameDeps): Promise<CaptureFrameResponse> {
  let sources: CaptureSourceLike[]
  try {
    sources = await deps.capturer.getSources({ types: ['screen'] })
  } catch (error) {
    if (error instanceof IpcError) throw error
    throw new IpcError('CAPTURE_FAILED', `screen capture failed: ${error instanceof Error ? error.message : String(error)}`)
  }
  const primaryId = deps.primaryDisplayId()
  const source = sources.find((candidate) => candidate.displayId !== undefined && candidate.displayId === primaryId) ?? sources[0]
  if (source === undefined) {
    throw new IpcError('CAPTURE_FAILED', 'screen capture failed: no screen source was available')
  }
  const thumbnail = source.thumbnail
  if (thumbnail.isEmpty()) {
    throw new IpcError(
      'CAPTURE_FAILED',
      'screen capture returned an empty image — grant the host app Screen Recording permission in macOS System Settings',
    )
  }
  const original = thumbnail.getSize()
  const image = original.width > CAPTURE_MAX_WIDTH ? thumbnail.resize({ width: CAPTURE_MAX_WIDTH }) : thumbnail
  const size = image.getSize()
  return { jpeg: toDataUrl(image.toJPEG(CAPTURE_JPEG_QUALITY)), width: size.width, height: size.height }
}
