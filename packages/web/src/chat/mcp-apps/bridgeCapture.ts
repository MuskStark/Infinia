/*
 * Shapes and validation for the `infinia/capture-frame` host extension
 * (specs/qrsync R11, revision 2026-12-22). Split out of bridge.ts for size:
 * the params are `{ region?: { x, y, w, h } }` — normalized coordinates,
 * omitted for a whole frame — and the answer is one JPEG frame of the
 * requested region, either a data URL (a stale preload) or raw bytes, with
 * the revision's `occluded` flag.
 *
 * The validation split mirrors the two hops. This host layer only refuses
 * what it cannot even describe to the platform (the -32602 answers); the
 * desktop's own strict envelope (ranges, crops) is a layer below and its
 * failures surface as the -32000 capture failure.
 */

/** The `infinia/capture-frame` request's region: normalized, `w`/`h` > 0. */
export interface CaptureFrameRegion {
  x: number
  y: number
  w: number
  h: number
}

/** The `infinia/capture-frame` answer: one JPEG frame and its pixel size. */
export interface CaptureFrameResult {
  /** Raw JPEG bytes from the current desktop bridge; a data URL from a stale one. */
  jpeg: string | Uint8Array
  width: number
  height: number
  /**
   * 〔R11 rev 2026-12-22〕Whether the main window's rectangle intersects the
   * captured area. The field is new at the revision: a stale preload answering
   * the old `{jpeg, width, height}` shape reads as `false` at the answer.
   */
  occluded: boolean
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/**
 * The request's region, or `null` when the params are malformed (the caller
 * answers -32602 and captures nothing). Loose by contract: a present
 * `region` must be an object carrying the four finite numbers; the region
 * itself is rebuilt from those numbers, so no extra keys ride to the
 * platform, and the desktop's strict envelope owns the ranges. No `region`
 * key means the whole frame (`undefined`).
 */
export function captureRegionOf(params: Record<string, unknown>): CaptureFrameRegion | undefined | null {
  if (Object.keys(params).some((key) => key !== 'region')) return null
  const region = params['region']
  if (region === undefined) return undefined
  if (!isPlainObject(region)) return null
  const { x, y, w, h } = region
  return isFiniteNumber(x) && isFiniteNumber(y) && isFiniteNumber(w) && isFiniteNumber(h)
    ? { x, y, w, h }
    : null
}

/** Whether the platform's answer is a shaped frame: a JPEG data URL or non-empty JPEG bytes, plus a positive pixel size. */
export function captureFrameShapeHolds(frame: CaptureFrameResult): boolean {
  const jpegOk =
    (typeof frame.jpeg === 'string' && frame.jpeg.startsWith('data:image/jpeg')) ||
    (frame.jpeg instanceof Uint8Array && frame.jpeg.byteLength > 0)
  return (
    jpegOk &&
    Number.isFinite(frame.width) &&
    Number.isFinite(frame.height) &&
    frame.width > 0 &&
    frame.height > 0
  )
}
