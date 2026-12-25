/*
 * Host side of the MCP Apps bridge (specs/mcp R27–R30, card R6.7 §2). The
 * wire protocol is never hand-rolled: `AppBridge` and `PostMessageTransport`
 * come from the official `@modelcontextprotocol/ext-apps` package (R34); this
 * factory only registers the host's handlers and owns the app-side policy —
 * the R28 tool-visibility check, the in-card confirmations and the call
 * record, the R30 link/message confirmations, and the R27 handshake timer.
 *
 * 〔2026-12-12 · 卡 R9.9〕One project extension rides the same bridge (S-07
 * R30a): `infinia/pick-path` opens the platform's native file / folder dialog
 * for an App. Upstream has no such method, so it is declared under the
 * `experimental` host capabilities — and only for a built-in server's App on
 * a host that has the picker.
 *
 * 〔2026-12-21 · 卡「QRSync App + host」〕`infinia/capture-frame` (S-07 R30b,
 * specs/qrsync R11) rides the same way: the desktop shell grabs one JPEG frame
 * of the primary display — since the R11 revision (2026-12-22) optionally
 * cropped to the App's normalized region and answered as raw bytes — so the
 * Offline Transfer App can decode it. Declared only for a built-in server's
 * App on a host that has the capture, enforced per request exactly like the
 * pick. The extension's shapes live in `bridgeCapture.ts`; its handler — and
 * the revision's two siblings `infinia/select-region` (the full-screen
 * overlay drag) and `infinia/hide-for-capture` (hide/restore the main window
 * while frames are taken) — live in `bridgeHostMethods.ts`.
 *
 * Error codes: the SDK passes a thrown error's numeric `code` straight into
 * the JSON-RPC error response (its `encodeErrorCode` is the identity for
 * -32602/-32000), so the spec's `-32602` invalid-argument answers and
 * `-32000` denial answers are produced without re-implementing protocol code.
 */
import {
  AppBridge,
  PostMessageTransport,
  type McpUiHostCapabilities,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps/app-bridge'

import { ApiError } from '@infinia/v2-client'

import type { CaptureFrameRegion, CaptureFrameResult } from './bridgeCapture.js'
import {
  ANY_PARAMS,
  CAPTURE_FRAME_METHOD,
  codedError,
  HIDE_FOR_CAPTURE_METHOD,
  registerCaptureMethods,
  SELECT_REGION_METHOD,
  type SelectRegionAnswer,
} from './bridgeHostMethods.js'
import { toolResultParams } from './toolResult.js'

export { toolResultParams }
export type { CaptureFrameRegion, CaptureFrameResult } from './bridgeCapture.js'
export { CAPTURE_FRAME_METHOD, HIDE_FOR_CAPTURE_METHOD, SELECT_REGION_METHOD } from './bridgeHostMethods.js'
export type { SelectRegionAnswer } from './bridgeHostMethods.js'

/** Host identification sent in the `ui/initialize` answer (R27). */
const HOST_NAME = 'infinia'
/** Mirrors the app version of the monorepo; the real build version comes from the host shell. */
const HOST_VERSION = '0.1.0'

/** R27: the handshake must complete within 15 s or the card fails. */
export const HANDSHAKE_TIMEOUT_MS = 15000

/** R26: a single message over 256 KiB serialized is dropped silently (E27). */
export const MAX_MESSAGE_BYTES = 256 * 1024

/** The project's pick extension (S-07 R30a, card R9.9): upstream has no native picker method. */
export const PICK_PATH_METHOD = 'infinia/pick-path'

/** The validated `infinia/pick-path` params: which dialog, and the file dialog's type filters. */
interface PickPathParams {
  kind: 'file' | 'directory'
  accept?: readonly string[]
}

const PICK_ACCEPT_MAX = 8
const PICK_ACCEPT_LENGTH_MAX = 64

/**
 * `infinia/pick-path` params or null: `kind` must be `file` or `directory`;
 * only the file dialog takes `accept` — at most {@link PICK_ACCEPT_MAX} short
 * non-empty strings handed to the system dialog as its type filter. No other
 * key is allowed.
 */
function pickPathParamsOf(raw: unknown): PickPathParams | null {
  if (!isPlainObject(raw)) return null
  if (Object.keys(raw).some((key) => key !== 'kind' && key !== 'accept')) return null
  const kind = raw['kind']
  if (kind !== 'file' && kind !== 'directory') return null
  const accept = raw['accept']
  if (accept === undefined) return { kind }
  if (
    kind !== 'file' ||
    !Array.isArray(accept) ||
    accept.length > PICK_ACCEPT_MAX ||
    !accept.every((entry) => typeof entry === 'string' && entry.length > 0 && entry.length <= PICK_ACCEPT_LENGTH_MAX)
  ) {
    return null
  }
  return { kind, accept }
}

export type AppConfirmRequest =
  | { kind: 'tool'; tool: string; input: unknown }
  | { kind: 'link'; url: string }
  | { kind: 'message'; text: string }

/** One entry of the card's in-card call record (R28): tool, time, outcome. */
export interface AppCallRecord {
  readonly tool: string
  readonly at: string
  readonly outcome: string
}

/** Narrow view of the client MCP api the bridge needs. */
export interface AppBridgeDeps {
  readonly serverId: string
  /** 〔2026-12-11 修订 · 卡 R8.5〕`null` = the tools-page App (no session). */
  readonly sessionId: string | null
  readResource(serverId: string, uri: string): Promise<{ uri: string; mimeType: string; text: string; meta: Record<string, unknown> }>
  listTools(serverId: string): Promise<readonly { name: string; description: string; ui?: { visibility?: readonly string[] | undefined } | undefined }[]>
  callTool(
    serverId: string,
    body: { name: string; arguments?: Record<string, unknown> | undefined; sessionId: string | null; approvalId?: string | undefined },
  ): Promise<
    | { kind: 'result'; result: { content: unknown[]; isError: boolean; meta?: Record<string, unknown> | undefined } }
    | { kind: 'pending'; approvalId: string; options: string[] }
  >
  resolveAppApproval(approvalId: string, decision: 'allow-once' | 'deny'): Promise<unknown>
  openExternal(url: string): Promise<void>
  setDraft(text: string): void
  /**
   * 〔2026-12-12 · 卡 R9.9〕Whether the handshake declares the pick extension
   * (S-07 R30a): the host has native pickers and the owning server is not
   * known to be a user server. Only a built-in server's App is served.
   */
  readonly pathPick: boolean
  /**
   * Re-read on every request: the pick is served only while it holds. The
   * servers list may not have been in when the bridge was built, so the
   * declaration is optimistic and this is the enforcement.
   */
  readonly pathPickAllowed: () => boolean
  /** Opens the platform's dialog; the chosen absolute path, or null when cancelled. */
  pickPath(kind: 'file' | 'directory', accept?: readonly string[]): Promise<string | null>
  /**
   * 〔卡「QRSync App + host」· S-07 R30b〕Whether the handshake declares the
   * capture extension (specs/qrsync R11): the host's platform bridge has
   * `captureFrame` and the owning server is not known to be a user server.
   */
  readonly captureFrame: boolean
  /** The capture's per-request counterpart of {@link AppBridgeDeps.pathPickAllowed}. */
  readonly captureFrameAllowed: () => boolean
  /**
   * One JPEG frame of the primary display, cropped to the App's normalized
   * `region` when given (specs/qrsync R11 rev 2026-12-22); null when the
   * platform bridge has no capture (must not happen while
   * `captureFrameAllowed` holds — answered as a failure).
   */
  captureFrameOnce(region?: CaptureFrameRegion): Promise<CaptureFrameResult | null>
  /**
   * 〔specs/qrsync R11 rev 2026-12-22〕Whether the handshake declares the
   * select-region extension: the host's platform bridge has `selectRegion`
   * and the owning server is not known to be a user server.
   */
  readonly selectRegion: boolean
  /** The select-region's per-request counterpart of {@link AppBridgeDeps.pathPickAllowed}. */
  readonly selectRegionAllowed: () => boolean
  /**
   * One pass of the desktop's full-screen region overlay: the dragged
   * normalized region, or null on Esc or a stray click (E16f). Null only
   * when the platform bridge has no `selectRegion` (must not happen while
   * `selectRegionAllowed` holds — answered as a failure); the wiring wraps
   * the desktop's bare cancel-null so a cancel and a missing bridge stay
   * distinguishable. May stay pending for minutes: like the pick's native
   * dialog, nothing times it out.
   */
  selectRegionOnce(): Promise<SelectRegionAnswer | null>
  /**
   * 〔specs/qrsync R11 rev 2026-12-22〕Whether the handshake declares the
   * hide-for-capture extension (E16g): the host's platform bridge has
   * `hideForCapture` and the owning server is not known to be a user server.
   */
  readonly hideForCapture: boolean
  /** The hide-for-capture's per-request counterpart of {@link AppBridgeDeps.pathPickAllowed}. */
  readonly hideForCaptureAllowed: () => boolean
  /**
   * Hides (`true`) or restores and focuses (`false`) the main window during
   * a capture; the platform answers nothing (void). Null when the platform
   * bridge lacks the method (must not happen while `hideForCaptureAllowed`
   * holds — answered as a failure).
   */
  hideForCaptureOnce(hidden: boolean): Promise<unknown>
  /**
   * 〔卡 R17 · specs/qrsync〕The card's height clamp ceiling: 640 in chat
   * (R25); the tools page passes its stage height so a resident App may fill
   * the stage.
   */
  readonly maxHeightPx?: number | undefined
  hostContext: McpUiHostContext
  confirm(request: AppConfirmRequest): Promise<boolean>
  log(level: 'info' | 'error', message: string): void
  onHeight(height: number): void
  onReady(): void
  onTimeout(): void
  onCallRecorded?: (() => void) | undefined
  /** Test seam; defaults to {@link HANDSHAKE_TIMEOUT_MS}. */
  timeoutMs?: number | undefined
}

export interface HostedAppBridge {
  bridge: AppBridge
  /** In-card call record (R28); newest last. Mutated in place — read via `onCallRecorded`. */
  readonly calls: readonly AppCallRecord[]
  transportFor(contentWindow: Window): PostMessageTransport
  dispose(): Promise<void>
}

type CallToolParams = Parameters<NonNullable<AppBridge['oncalltool']>>[0]
type CallToolResult = Awaited<ReturnType<NonNullable<AppBridge['oncalltool']>>>
type TransportOnMessage = NonNullable<PostMessageTransport['onmessage']>

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Maps a route failure onto the iframe answer per R28. */
function toolFailure(error: unknown): Error {
  if (error instanceof ApiError) {
    if (error.status === 403) return codedError(-32000, 'tool call denied by user')
    return codedError(-32000, `${error.code}: tool call failed`)
  }
  return error instanceof Error ? error : new Error(String(error))
}

function resourceFailure(error: unknown): Error {
  if (error instanceof ApiError) return codedError(-32000, `${error.code}: resource read failed`)
  return error instanceof Error ? error : new Error(String(error))
}

/** The JSON-RPC result for a route answer: content/isError plus `_meta` (R23/R28). */
function resultOf(result: {
  content: unknown[]
  isError: boolean
  meta?: Record<string, unknown> | undefined
}): CallToolResult {
  const out: { content: unknown[]; isError: boolean; _meta?: Record<string, unknown> } = {
    content: result.content,
    isError: result.isError,
  }
  if (result.meta !== undefined) out._meta = result.meta
  // The route narrows content to JSON values; on the wire they are blocks.
  return out as CallToolResult
}

function serializedBytesOf(message: unknown): number {
  const text = JSON.stringify(message) ?? ''
  return typeof TextEncoder === 'function' ? new TextEncoder().encode(text).length : text.length
}

/**
 * Wraps the transport's `onmessage` so frames over {@link MAX_MESSAGE_BYTES}
 * are dropped before the protocol sees them (E27); the transport itself
 * already rejects frames whose `source` is not the iframe window. The SETTER
 * does the wrapping — the SDK's `connect()` chains whatever `onmessage` read
 * before assigning its own dispatcher, so a wrapping GETTER would loop.
 */
function guardTransport(transport: PostMessageTransport): void {
  let current: TransportOnMessage | undefined
  Object.defineProperty(transport, 'onmessage', {
    configurable: true,
    get: (): TransportOnMessage | undefined => current,
    set: (value: TransportOnMessage | undefined) => {
      current =
        value === undefined
          ? undefined
          : (message, extra) => {
              if (serializedBytesOf(message) <= MAX_MESSAGE_BYTES) value(message, extra)
            }
    },
  })
}

function clampHeight(height: number, maxHeightPx: number | undefined): number {
  const max = maxHeightPx ?? 640
  return Math.min(max, Math.max(80, Math.ceil(height)))
}

export function createAppBridge(deps: AppBridgeDeps): HostedAppBridge {
  // R30a/R30b: the project extensions are declared only where they are served.
  const experimental: Record<string, Record<string, never>> = {}
  if (deps.pathPick) experimental[PICK_PATH_METHOD] = {}
  if (deps.captureFrame) experimental[CAPTURE_FRAME_METHOD] = {}
  if (deps.selectRegion) experimental[SELECT_REGION_METHOD] = {}
  if (deps.hideForCapture) experimental[HIDE_FOR_CAPTURE_METHOD] = {}
  const hostCapabilities: McpUiHostCapabilities =
    Object.keys(experimental).length > 0 ? { experimental } : {}
  const bridge = new AppBridge(null, { name: HOST_NAME, version: HOST_VERSION }, hostCapabilities, { hostContext: deps.hostContext })
  const calls: AppCallRecord[] = []
  let ready = false
  let timeoutTimer: ReturnType<typeof setTimeout> | null = null

  const record = (tool: string, outcome: string): void => {
    calls.push({ tool, at: new Date().toISOString(), outcome })
    deps.onCallRecorded?.()
  }

  const clearHandshakeTimer = (): void => {
    if (timeoutTimer !== null) {
      clearTimeout(timeoutTimer)
      timeoutTimer = null
    }
  }

  // — R27 lifecycle: ready flips on `ui/notifications/initialized`. —
  bridge.addEventListener('initialized', () => {
    ready = true
    clearHandshakeTimer()
    deps.onReady()
  })
  bridge.onsizechange = (params) => {
    if (typeof params.height === 'number') deps.onHeight(clampHeight(params.height, deps.maxHeightPx))
  }

  // — R28: tools/call from the App. —
  bridge.oncalltool = async (params) => {
    if (!ready) throw codedError(-32000, 'tool call before initialized')
    const tools = await deps.listTools(deps.serverId)
    const tool = tools.find((candidate) => candidate.name === params.name)
    const visibility = tool?.ui?.visibility ?? ['model', 'app']
    if (tool === undefined || !visibility.includes('app')) throw codedError(-32602, 'unknown tool')
    const args = params.arguments
    const body = {
      name: params.name,
      ...(args !== undefined ? { arguments: args } : {}),
      sessionId: deps.sessionId,
    }
    try {
      const first = await deps.callTool(deps.serverId, body)
      if (first.kind === 'result') {
        record(params.name, 'ok')
        return resultOf(first.result)
      }
      const allowed = await deps.confirm({ kind: 'tool', tool: params.name, input: args ?? {} })
      if (!allowed) {
        try {
          await deps.resolveAppApproval(first.approvalId, 'deny')
        } catch {
          // A refused deny registration never blocks the user's answer (R28).
        }
        record(params.name, 'denied')
        throw codedError(-32000, 'tool call denied by user')
      }
      await deps.resolveAppApproval(first.approvalId, 'allow-once')
      const second = await deps.callTool(deps.serverId, { ...body, approvalId: first.approvalId })
      if (second.kind !== 'result') throw codedError(-32000, 'APPROVAL_CONFLICT: tool call failed')
      record(params.name, 'ok')
      return resultOf(second.result)
    } catch (error) {
      if (error instanceof Error && error.message === 'tool call denied by user') throw error
      const failure = toolFailure(error)
      record(params.name, failure.message === 'tool call denied by user' ? 'denied' : `error:${failure.message.split(':')[0] ?? ''}`)
      throw failure
    }
  }

  // — R30: ui/open-link. —
  bridge.onopenlink = async (params) => {
    let url: URL
    try {
      url = new URL(params.url)
    } catch {
      throw codedError(-32602, 'unsupported link')
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw codedError(-32602, 'unsupported link')
    const allowed = await deps.confirm({ kind: 'link', url: params.url })
    if (!allowed) throw codedError(-32000, 'link denied by user')
    await deps.openExternal(params.url)
    return {}
  }

  // — R30: ui/message. —
  bridge.onmessage = async (params) => {
    const content = params.content
    if (params.role !== 'user' || !Array.isArray(content) || content.length === 0 || !content.every((block) => block.type === 'text')) {
      throw codedError(-32602, 'invalid message')
    }
    const text = content.map((block) => block.text).join('\n')
    const allowed = await deps.confirm({ kind: 'message', text })
    if (!allowed) throw codedError(-32000, 'message denied by user')
    deps.setDraft(text)
    return {}
  }

  // — R28: resources/read — only this server's `ui://` resources. —
  bridge.onreadresource = async (params) => {
    if (!params.uri.startsWith('ui://')) throw codedError(-32602, 'unsupported resource')
    try {
      const resource = await deps.readResource(deps.serverId, params.uri)
      return { contents: [{ uri: resource.uri, mimeType: resource.mimeType, text: resource.text }] }
    } catch (error) {
      throw resourceFailure(error)
    }
  }

  // — R28: tools/list — the route carries no input schema, so the view gets a
  // bare `{"type":"object"}` per tool. —
  bridge.setRequestHandler('tools/list', async () => {
    const tools = await deps.listTools(deps.serverId)
    return {
      tools: tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: { type: 'object' as const },
      })),
    }
  })
  bridge.onlistresources = async () => ({ resources: [] })

  // — R30a: infinia/pick-path (card R9.9). The system dialog is the user's
  // consent, so there is no confirm bar; a wrong shape never opens one. —
  bridge.setRequestHandler(PICK_PATH_METHOD, { params: ANY_PARAMS }, async (raw: unknown) => {
    if (!deps.pathPickAllowed()) throw codedError(-32601, 'method not found')
    if (!ready) throw codedError(-32000, 'path pick before initialized')
    const params = pickPathParamsOf(raw)
    if (params === null) throw codedError(-32602, 'invalid pick request')
    try {
      return { path: await deps.pickPath(params.kind, params.accept) }
    } catch {
      // The platform's own failure (a rejected IPC call) is not the App's business.
      throw codedError(-32000, 'path pick failed')
    }
  })

  // — S-07 R30b: the capture family (specs/qrsync R11, rev 2026-12-22) —
  // `infinia/capture-frame`, `infinia/select-region`, `infinia/hide-for-capture`.
  // Like the pick, all three serve built-in servers' Apps only, refuse per
  // request when the declaration no longer holds, and are registered by the
  // sibling module that owns their params, answers and validation.
  registerCaptureMethods(bridge, deps, () => ready)

  const transportFor = (contentWindow: Window): PostMessageTransport => {
    const transport = new PostMessageTransport(contentWindow, contentWindow)
    guardTransport(transport)
    if (timeoutTimer === null) {
      timeoutTimer = setTimeout(() => {
        if (!ready) deps.onTimeout()
      }, deps.timeoutMs ?? HANDSHAKE_TIMEOUT_MS)
    }
    return transport
  }

  const dispose = async (): Promise<void> => {
    ready = false
    clearHandshakeTimer()
    try {
      await bridge.close()
    } catch {
      // Closing an unconnected bridge is a no-op for the card.
    }
  }

  return { bridge, calls, transportFor, dispose }
}
