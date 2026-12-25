/*
 * Request handlers for the project extensions that ride the MCP-Apps bridge
 * beyond the SDK's own surface — the S-07 R30b capture family (specs/qrsync
 * R11, revision 2026-12-22): `infinia/capture-frame`,
 * `infinia/select-region` and `infinia/hide-for-capture`. Split out of
 * bridge.ts for size; the declare-from-cache / enforce-per-request split,
 * the -32601/-32000/-32602 answers and the English developer messages follow
 * the pick (R30a). The shared JSON-RPC helpers live here too, so the
 * dependency stays one-way (bridge.ts imports this module, never the
 * reverse at runtime — only the deps *type* is read back).
 */
import type { AppBridge } from '@modelcontextprotocol/ext-apps/app-bridge'

import { captureFrameShapeHolds, captureRegionOf, type CaptureFrameRegion, type CaptureFrameResult } from './bridgeCapture.js'
import type { AppBridgeDeps } from './bridge.js'

/** The project's screen-capture extension (S-07 R30b, specs/qrsync R11). */
export const CAPTURE_FRAME_METHOD = 'infinia/capture-frame'

/** The project's region-picker extension (specs/qrsync R11 rev 2026-12-22). */
export const SELECT_REGION_METHOD = 'infinia/select-region'

/** The project's hide-window extension (specs/qrsync R11 rev 2026-12-22). */
export const HIDE_FOR_CAPTURE_METHOD = 'infinia/hide-for-capture'

/** The `infinia/select-region` answer: the dragged normalized region, or null (E16f). */
export interface SelectRegionAnswer {
  region: { x: number; y: number; w: number; h: number } | null
}

/** One JSON-RPC error answer carrying the spec's numeric code (R30a/R30b). */
export function codedError(code: number, message: string): Error {
  const error = new Error(message) as Error & { code: number }
  error.code = code
  return error
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * A permissive StandardSchemaV1 for the extensions' params: the handlers
 * validate them themselves, so a wrong shape answers the spec's own message
 * instead of the SDK's schema error.
 */
export const ANY_PARAMS = {
  '~standard': {
    version: 1 as const,
    vendor: 'infinia',
    validate: (value: unknown): { value: unknown } => ({ value }),
  },
}

/** `infinia/select-region` params: exactly `{}` — the overlay owns the interaction. */
function selectRegionParamsHold(raw: unknown): boolean {
  return isPlainObject(raw) && Object.keys(raw).length === 0
}

/** `infinia/hide-for-capture` params: strictly `{ hidden: boolean }`. */
function hideForCaptureParamsOf(raw: unknown): { hidden: boolean } | null {
  if (!isPlainObject(raw)) return null
  if (Object.keys(raw).some((key) => key !== 'hidden')) return null
  const hidden = raw['hidden']
  return typeof hidden === 'boolean' ? { hidden } : null
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/**
 * The select-region answer's region: four finite numbers inside the
 * normalized range (R11: normalized to the primary display), else `null` —
 * a malformed preload answer reads as a cancel, never as a failure.
 */
export function selectRegionRegionOf(answer: unknown): SelectRegionAnswer['region'] {
  if (!isPlainObject(answer)) return null
  const region = answer['region']
  if (!isPlainObject(region)) return null
  const { x, y, w, h } = region
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(w) || !isFiniteNumber(h)) return null
  const inRange = x >= 0 && x <= 1 && y >= 0 && y <= 1 && w > 0 && w <= 1 && h > 0 && h <= 1
  return inRange ? { x, y, w, h } : null
}

/**
 * Registers the capture family's request handlers on the bridge. They are
 * registered unconditionally — an undeclared extension refuses per request
 * with -32601, exactly like the pick — and every handler re-checks the R27
 * handshake before touching the platform.
 */
export function registerCaptureMethods(bridge: AppBridge, deps: AppBridgeDeps, readyOf: () => boolean): void {
  // — S-07 R30b: infinia/capture-frame (specs/qrsync R11, rev 2026-12-22).
  // Like the pick, the capture serves built-in servers' Apps only; the
  // params are `{}` or `{ region: {x, y, w, h} }` (normalized, R11), and the
  // answer is one JPEG frame — raw bytes over the structured-clone
  // postMessage, a data URL from a stale preload — with its pixel size and
  // the revision's `occluded` flag (missing on a stale preload → false). —
  bridge.setRequestHandler(CAPTURE_FRAME_METHOD, { params: ANY_PARAMS }, async (raw: unknown) => {
    if (!deps.captureFrameAllowed()) throw codedError(-32601, 'method not found')
    if (!readyOf()) throw codedError(-32000, 'capture frame before initialized')
    if (!isPlainObject(raw)) throw codedError(-32602, 'invalid capture request')
    const region = captureRegionOf(raw)
    if (region === null) throw codedError(-32602, 'invalid capture request')
    const frame = await captureFrameAnswer(deps, region)
    return { jpeg: frame.jpeg, width: frame.width, height: frame.height, occluded: frame.occluded === true }
  })

  // — specs/qrsync R11 rev 2026-12-22: infinia/select-region. The params are
  // exactly `{}`; the answer is `{ region: {x, y, w, h} | null }` (E16f).
  // The overlay drag may keep the request pending for minutes — like the
  // pick's native dialog, nothing on this side times it out. —
  bridge.setRequestHandler(SELECT_REGION_METHOD, { params: ANY_PARAMS }, async (raw: unknown) => {
    if (!deps.selectRegionAllowed()) throw codedError(-32601, 'method not found')
    if (!readyOf()) throw codedError(-32000, 'select region before initialized')
    if (!selectRegionParamsHold(raw)) throw codedError(-32602, 'invalid select-region request')
    let answer: unknown
    try {
      answer = await deps.selectRegionOnce()
    } catch {
      answer = null
    }
    // `null` = the platform bridge is missing or stale (must not happen
    // while the extension is served) or the platform failed; a shaped
    // answer normalizes its region per {@link selectRegionRegionOf}.
    if (answer === null) throw codedError(-32000, 'select region failed')
    return { region: selectRegionRegionOf(answer) }
  })

  // — specs/qrsync R11 rev 2026-12-22: infinia/hide-for-capture. The params
  // are strictly `{ hidden: boolean }`; the answer is `{}` (E16g) — the
  // platform itself answers nothing (void). —
  bridge.setRequestHandler(HIDE_FOR_CAPTURE_METHOD, { params: ANY_PARAMS }, async (raw: unknown) => {
    if (!deps.hideForCaptureAllowed()) throw codedError(-32601, 'method not found')
    if (!readyOf()) throw codedError(-32000, 'hide for capture before initialized')
    const params = hideForCaptureParamsOf(raw)
    if (params === null) throw codedError(-32602, 'invalid hide-for-capture request')
    let hidden: unknown
    try {
      hidden = await deps.hideForCaptureOnce(params.hidden)
    } catch {
      hidden = null
    }
    if (hidden === null) throw codedError(-32000, 'hide for capture failed')
    return {}
  })
}

/** One validated capture; every failure path answers the same -32000 code. */
async function captureFrameAnswer(
  deps: AppBridgeDeps,
  region: CaptureFrameRegion | undefined,
): Promise<CaptureFrameResult> {
  let frame: CaptureFrameResult | null
  try {
    frame = await deps.captureFrameOnce(region)
  } catch {
    frame = null
  }
  if (frame === null || !captureFrameShapeHolds(frame)) {
    throw codedError(-32000, 'capture frame failed')
  }
  return frame
}
