import { z } from 'zod'

import { DesktopSettingsSchema, UpdateStatusSchema, type UpdateStatus } from '@infinia/v2-protocol'

import { IPC_CHANNELS } from './ipc-channels.js'

// Shared IPC contracts (spec S-20「接口」节): one strict Zod schema per invoke
// channel; the main process validates every incoming payload with these
// schemas (R12) and rejects mismatches with a structured error. The main
// process value-imports this module; the sandboxed preload imports only the
// *types* (`import type`), which are erased before the bridge ever runs.

// ---------------------------------------------------------------------------
// Request schemas — strict, so unknown keys are rejected (R12, E4).
// ---------------------------------------------------------------------------

export const BootstrapRequestSchema = z.strictObject({})
export const PickFilesRequestSchema = z.strictObject({
  multiple: z.boolean(),
  /** MIME types or extensions for the picker filter, e.g. `image/png`. */
  accept: z.array(z.string()).optional(),
})
export const PickDirectoryRequestSchema = z.strictObject({})
export const PickFilePathRequestSchema = z.strictObject({
  /** MIME types or extensions for the picker filter, e.g. `image/png` or `.xlsx`. */
  accept: z.array(z.string()).optional(),
})
// One JPEG frame for the qrsync App (specs/qrsync R11, 2026-12-22 revision):
// an optional normalized region — every coordinate finite in 0..1, `w`/`h` in
// (0, 1]; omitted = the whole frame. The main process crops the region
// natively before any resize and answers raw JPEG bytes over IPC (structured
// clone carries `Uint8Array`) — never a data URL, never base64.
export const CaptureFrameRegionSchema = z.strictObject({
  x: z.number().finite().min(0).max(1),
  y: z.number().finite().min(0).max(1),
  w: z.number().finite().gt(0).max(1),
  h: z.number().finite().gt(0).max(1),
})
export const CaptureFrameRequestSchema = z.strictObject({
  region: CaptureFrameRegionSchema.optional(),
})
export type CaptureFrameRegion = z.infer<typeof CaptureFrameRegionSchema>
// specs/qrsync R11 (2026-12-22 revision): `infinia/select-region` — the
// full-screen picker over the primary display; `{}` request, region or null
// answer (null = cancelled with Esc / a click without drag / an unusable
// drag). And `infinia/hide-for-capture`: hide / restore the main window while
// the App captures.
export const SelectRegionRequestSchema = z.strictObject({})
export const HideForCaptureRequestSchema = z.strictObject({ hidden: z.boolean() })
export const OpenExternalRequestSchema = z.strictObject({ url: z.string() })
export const RevealInFolderRequestSchema = z.strictObject({ path: z.string().min(1) })
export const CopyTextRequestSchema = z.strictObject({ text: z.string() })
export const CopyImageRequestSchema = z.strictObject({ pngBase64: z.string().min(1) })
export const NotifyRequestSchema = z.strictObject({
  title: z.string(),
  body: z.string().optional(),
})
export const WindowControlRequestSchema = z.strictObject({
  action: z.enum(['minimize', 'maximize', 'close']),
})
export const RestartBackendRequestSchema = z.strictObject({})
export const UpdateCheckRequestSchema = z.strictObject({})
export const CapabilitiesRequestSchema = z.strictObject({})
export const SetUnreadCountRequestSchema = z.strictObject({ count: z.number().int().min(0) })
export type SetDesktopSettingsRequest = z.infer<typeof SetDesktopSettingsRequestSchema>
export type SetPowerSaveBlockedRequest = z.infer<typeof SetPowerSaveBlockedRequestSchema>
// Window zoom factor (R25, card U19): mirrors Cherry Studio's app.adjust_zoom
// contract — a delta (or a reset) the main process resolves against its own
// persisted factor; the answer is the effective factor after the adjustment.
export const AdjustZoomRequestSchema = z.strictObject({
  delta: z.number(),
  reset: z.boolean().optional(),
})
// Desktop-shell settings (specs/desktop R29, specs/settings R37): the
// renderer pushes the merged `ext.desktop` group; the main validates it
// strictly, persists the mirror and re-applies the live parts.
export const SetDesktopSettingsRequestSchema = DesktopSettingsSchema
export const SetPowerSaveBlockedRequestSchema = z.strictObject({ busy: z.boolean() })
export const ProxyTestRequestSchema = z.strictObject({})
export const OpenDevToolsRequestSchema = z.strictObject({})

// ---------------------------------------------------------------------------
// Response and push payload types (spec IPC table columns 4–5).
// ---------------------------------------------------------------------------

export type BootstrapRequest = z.infer<typeof BootstrapRequestSchema>
export type PickFilesRequest = z.infer<typeof PickFilesRequestSchema>
export type PickDirectoryRequest = z.infer<typeof PickDirectoryRequestSchema>
export type PickFilePathRequest = z.infer<typeof PickFilePathRequestSchema>
export type CaptureFrameRequest = z.infer<typeof CaptureFrameRequestSchema>
export type SelectRegionRequest = z.infer<typeof SelectRegionRequestSchema>
export type HideForCaptureRequest = z.infer<typeof HideForCaptureRequestSchema>
export type OpenExternalRequest = z.infer<typeof OpenExternalRequestSchema>
export type RevealInFolderRequest = z.infer<typeof RevealInFolderRequestSchema>
export type CopyTextRequest = z.infer<typeof CopyTextRequestSchema>
export type CopyImageRequest = z.infer<typeof CopyImageRequestSchema>
export type NotifyRequest = z.infer<typeof NotifyRequestSchema>
export type WindowControlRequest = z.infer<typeof WindowControlRequestSchema>
export type RestartBackendRequest = z.infer<typeof RestartBackendRequestSchema>
export type UpdateCheckRequest = z.infer<typeof UpdateCheckRequestSchema>
export type CapabilitiesRequest = z.infer<typeof CapabilitiesRequestSchema>
export type SetUnreadCountRequest = z.infer<typeof SetUnreadCountRequestSchema>
export type AdjustZoomRequest = z.infer<typeof AdjustZoomRequestSchema>

export interface BootstrapResponse {
  token: string
  port: number
  pid: number
}

export interface PickedFilePayload {
  name: string
  mediaType: string
  sizeBytes: number
  contentBase64: string
}

export interface PickFilesResponse {
  files: PickedFilePayload[]
}

export interface PickDirectoryResponse {
  path: string | null
}

export interface PickFilePathResponse {
  path: string | null
}

/**
 * `platform:captureFrame` answer (specs/qrsync R11, 2026-12-22 revision): the
 * primary display — or the requested normalized region of it — as raw JPEG
 * bytes (`Uint8Array`, never a data URL or base64), with the answered pixel
 * size (at most 1280 px wide). `occluded` is true when the main window's
 * bounds (global logical points) intersect the selected region on the primary
 * display — the whole display when no region was given (E16e); a window
 * entirely on another display never occludes.
 */
export interface CaptureFrameResponse {
  jpeg: Uint8Array
  width: number
  height: number
  occluded: boolean
}

/**
 * `platform:selectRegion` answer (specs/qrsync R11, E16f): the dragged
 * rectangle normalized to the primary display, or null when the user
 * cancelled (Esc, a click without drag, a drag below the usable threshold).
 */
export interface SelectRegionResponse {
  region: CaptureFrameRegion | null
}

export interface OpenExternalResponse {
  ok: true
}

export interface RevealInFolderResponse {
  revealed: boolean
}

/** The `{}` response of the copy/notify/window/restart/setUnread channels. */
export type EmptyIpcResponse = Record<string, never>

export interface CapabilitiesResponse {
  desktop: true
  systemNotifications: boolean
  updates: boolean
}

/** `platform:adjustZoom` answer: the effective factor after the adjustment. */
export type AdjustZoomResponse = number

/** `platform:proxyTest` answer: one probe request through the session proxy. */
export interface ProxyTestResponse {
  ok: boolean
  status?: number | undefined
  message?: string | undefined
}

/** `platform:updateState` push — the server-side `UpdateStatus` (S-14 R29). */
export type UpdateStatusPayload = UpdateStatus

/** `platform:backendState` push — the supervisor state machine (spec 状态机节). */
export type BackendStatePayload = {
  state: 'starting' | 'ready' | 'failed'
  message?: string
}

export const BackendStatePayloadSchema = z.strictObject({
  state: z.enum(['starting', 'ready', 'failed']),
  message: z.string().optional(),
})

// ---------------------------------------------------------------------------
// Structured errors and the transport envelope (R10/R12: `{code, message}`).
// ---------------------------------------------------------------------------

export interface IpcErrorPayload {
  code: string
  message: string
}

/**
 * Every invoke answer crosses the bridge as an envelope so structured errors
 * survive Electron's invoke rejection (which would otherwise flatten to a
 * string). The preload unwraps it: `ok` → data, else a rejection whose error
 * object carries `.code` and `.message`.
 */
export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: IpcErrorPayload }

/** An error with a wire-visible code (R10 `INVALID_URL`, R12 `INVALID_PARAMS`). */
export class IpcError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'IpcError'
  }
}

// ---------------------------------------------------------------------------
// Per-channel behaviour helpers.
// ---------------------------------------------------------------------------

/** Only http/https may leave the app (R10, E6); everything else is INVALID_URL. */
export function assertHttpUrl(url: string): void {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new IpcError('INVALID_URL', `unsupported url: ${JSON.stringify(url)}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new IpcError('INVALID_URL', `unsupported url protocol ${JSON.stringify(parsed.protocol)}: only http and https may be opened externally`)
  }
}

// ---------------------------------------------------------------------------
// The preload bridge surface (spec「preload 暴露形状」节): method signatures
// match the `Platform` interface plus the two host-only extras
// (`setUnreadCount`, push subscriptions). `File`/`Blob` are renderer globals;
// preload assembles them from the payloads it receives (spec E8).
// ---------------------------------------------------------------------------

export interface InfiniaDesktopBridge {
  /** One-time bootstrap: token, port and backend pid (R3). */
  bootstrap(): Promise<BootstrapResponse>
  pickFiles(opts: PickFilesRequest): Promise<File[]>
  pickDirectory(): Promise<string | null>
  /** Absolute path of one chosen file (null when cancelled); nothing is read (card R9.9, S-20 R28). */
  pickFilePath(opts?: PickFilePathRequest): Promise<string | null>
  /** One JPEG frame of the primary display, optionally cropped to a normalized `region` (specs/qrsync R11). */
  captureFrame(opts?: CaptureFrameRequest): Promise<CaptureFrameResponse>
  /**
   * Opens the full-screen region picker over the primary display (specs/qrsync
   * R11, E16f): hides the main window, grabs one frame, lets the user drag a
   * rectangle on a transparent overlay, and answers the normalized region —
   * null on cancel. The main window is restored in every path.
   */
  selectRegion(): Promise<CaptureFrameRegion | null>
  /** Hides (true) or restores and focuses (false) the main window during capture (specs/qrsync R11, E16g). */
  hideForCapture(hidden: boolean): Promise<void>
  openExternal(url: string): Promise<void>
  revealInFolder(path: string): Promise<boolean>
  copyImageToClipboard(blob: Blob): Promise<void>
  copyText(text: string): Promise<void>
  notify(title: string, body?: string): Promise<void>
  windowControls(): {
    minimize(): Promise<void>
    maximize(): Promise<void>
    close(): Promise<void>
  }
  restartBackend(): Promise<void>
  updateCheck(): Promise<UpdateStatusPayload>
  /** Synchronous: the sandboxed preload answers from its own host knowledge. */
  capabilities(): CapabilitiesResponse
  setUnreadCount(count: number): Promise<void>
  /** Window zoom factor (R25, card U19): relay a delta/reset, get the effective factor. */
  adjustZoom(delta: number, reset?: boolean): Promise<AdjustZoomResponse>
  /** Desktop-shell settings push (R29): persist the mirror + re-apply live parts. */
  setDesktopSettings(settings: SetDesktopSettingsRequest): Promise<void>
  /** Turn-activity report (R29 ⑤): hold/release the power-save blocker. */
  setPowerSaveBlocked(busy: boolean): Promise<void>
  /** One probe request through the current session proxy (R29 ④). */
  proxyTest(): Promise<ProxyTestResponse>
  /** Open the main window's DevTools (R29 ⑦, developer-mode gated in the page). */
  openDevTools(): Promise<void>
  /** Push subscription; returns an unsubscribe function (R14). */
  onUpdateState(handler: (status: UpdateStatusPayload) => void): () => void
  /** Push subscription; returns an unsubscribe function (R14). */
  onBackendState(handler: (state: BackendStatePayload) => void): () => void
}
