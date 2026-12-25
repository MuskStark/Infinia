import type { App, McpUiHostContext, StandardSchemaV1 } from '@modelcontextprotocol/ext-apps'
import type { CaptureFrame, Region } from '../types.js'
import type { BridgeClient, InitialCall } from './client.js'
import { inferTool, mapCallFailure, mapToolResult, type ToolResult } from './result.js'

export const APP_INFO = { name: 'infinia-qrsync', version: '1.0.0' } as const

/** The host's pick extension (S-07 R30a): the native file / folder pickers. */
export const PICK_PATH_METHOD = 'infinia/pick-path'

/** The host's screen-capture extension (S-07 R30b, specs/qrsync R11). */
export const CAPTURE_FRAME_METHOD = 'infinia/capture-frame'

/** The host's full-screen region picker (specs/qrsync R11, revision 2026-12-22). */
export const SELECT_REGION_METHOD = 'infinia/select-region'

/** The host's hide / restore of the main window during capture (R11, 2026-12-22). */
export const HIDE_FOR_CAPTURE_METHOD = 'infinia/hide-for-capture'

/**
 * The wire answers `{ path }` / `{ jpeg, width, height }`, checked loosely —
 * the strictness lives in the callers (pickPath / captureFrame).
 */
const LOOSE_RESULT: StandardSchemaV1<unknown, Record<string, unknown>> = {
  '~standard': {
    version: 1,
    vendor: 'infinia',
    types: { input: undefined, output: {} },
    validate: (value: unknown) =>
      typeof value === 'object' && value !== null && !Array.isArray(value)
        ? { value: value as Record<string, unknown> }
        : { issues: [{ message: 'extension result is not an object' }] },
  },
}

/**
 * Tool calls answer in sub-seconds, but a native picker dialog can stay open
 * for minutes (card R9.9) and a capture poll runs continuously: 2e9 ms stays
 * below the 2^31-1 setTimeout ceiling, so the promise stays pending until the
 * host answers.
 */
const LONG_TIMEOUT_MS = 2_000_000_000

/** True exactly when the host declared the method as a non-null, non-array object. */
function declares(instance: App, method: string): boolean {
  const declared = instance.getHostCapabilities()?.experimental?.[method]
  return typeof declared === 'object' && declared !== null && !Array.isArray(declared)
}

export interface AppBridgeClient extends BridgeClient {
  /** Registers the notification listeners; runs before the handshake completes. */
  attach(app: App): void
  /** Called once the handshake has completed; publishes host context and any initial pair. */
  markConnected(): void
}

export function createAppBridgeClient(onChange?: () => void): AppBridgeClient {
  let app: App | null = null
  let hostToolName: string | null = null
  let recordedInput: Record<string, unknown> | null = null
  let recordedResult: ToolResult | null = null
  let initialPublished = false

  function publishInitial(): void {
    if (initialPublished || recordedInput === null || recordedResult === null) return
    initialPublished = true
    const input = recordedInput
    const result = recordedResult
    const tool = hostToolName ?? inferTool(result, input)
    if (tool === null) return
    const initial: InitialCall = { tool, input, result }
    client.initial = initial
    onChange?.()
  }

  function applyContext(context: McpUiHostContext | undefined): void {
    client.locale = typeof context?.locale === 'string' && context.locale.startsWith('en') ? 'en' : 'zh'
    client.theme = context?.theme === 'dark' ? 'dark' : 'light'
    onChange?.()
  }

  async function callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    if (app === null) return { ok: false, code: 'DENIED', message: 'bridge is not connected' }
    try {
      const result = await app.callServerTool({ name, arguments: args }, { timeout: LONG_TIMEOUT_MS })
      return mapToolResult(result)
    } catch (error) {
      return mapCallFailure(error)
    }
  }

  const client: AppBridgeClient = {
    ready: false,
    locale: 'zh',
    theme: 'light',
    initial: null,
    canPickPath: false,
    canCaptureFrame: false,
    canSelectRegion: false,

    prepare(args) {
      const request: Record<string, unknown> = {}
      if (args.path !== undefined) request['path'] = args.path
      if (args.text !== undefined) request['text'] = args.text
      if (args.fileName !== undefined) request['fileName'] = args.fileName
      if (args.chunkSize !== undefined) request['chunkSize'] = args.chunkSize
      if (args.ecc !== undefined) request['ecc'] = args.ecc
      return callTool('prepare', request)
    },
    frames(args: { transferId: string; from: number; count: number }): Promise<ToolResult> {
      return callTool('frames', { ...args })
    },
    end(args: { transferId: string; played?: boolean }): Promise<ToolResult> {
      const request: Record<string, unknown> = { transferId: args.transferId }
      if (args.played !== undefined) request['played'] = args.played
      return callTool('end', request)
    },
    saveOpen(args: { fileName: string; size: number; sha256?: string }): Promise<ToolResult> {
      const request: Record<string, unknown> = { fileName: args.fileName, size: args.size }
      if (args.sha256 !== undefined) request['sha256'] = args.sha256
      return callTool('save_open', request)
    },
    saveAppend(args: { saveId: string; dataBase64: string }): Promise<ToolResult> {
      return callTool('save_append', { ...args })
    },
    saveCommit(args: { saveId: string; directory: string }): Promise<ToolResult> {
      return callTool('save_commit', { ...args })
    },
    saveAbort(args: { saveId: string }): Promise<ToolResult> {
      return callTool('save_abort', { ...args })
    },
    historyList(args: { limit?: number; offset?: number }): Promise<ToolResult> {
      const request: Record<string, unknown> = {}
      if (args.limit !== undefined) request['limit'] = args.limit
      if (args.offset !== undefined) request['offset'] = args.offset
      return callTool('history_list', request)
    },
    historyDelete(args: { id: string }): Promise<ToolResult> {
      return callTool('history_delete', { ...args })
    },

    async pickPath(kind: 'file' | 'directory'): Promise<string | null> {
      if (app === null) return null
      // The transfer accepts any file, so the file dialog carries no filter.
      const params: Record<string, unknown> =
        kind === 'file' ? { kind: 'file' } : { kind: 'directory' }
      try {
        const result = await app.request({ method: PICK_PATH_METHOD, params }, LOOSE_RESULT, {
          timeout: LONG_TIMEOUT_MS,
        })
        return typeof result['path'] === 'string' ? result['path'] : null
      } catch {
        // A denial, a timeout or a malformed answer all read as "the dialog was cancelled".
        return null
      }
    },

    async captureFrame(region?: Region | null): Promise<CaptureFrame | null> {
      if (app === null) return null
      // R11 (revision 2026-12-22): the selected region rides along, normalized;
      // the host answers the already-cropped frame. No region → `{}` params.
      const params: Record<string, unknown> = {}
      if (region !== undefined && region !== null) {
        params['region'] = { x: region.x, y: region.y, w: region.w, h: region.h }
      }
      try {
        const result = await app.request({ method: CAPTURE_FRAME_METHOD, params }, LOOSE_RESULT, {
          timeout: LONG_TIMEOUT_MS,
        })
        const rawJpeg: unknown = result['jpeg']
        const width = result['width']
        const height = result['height']
        // Both wire shapes (R11 revision): a data URL string or raw JPEG bytes.
        const jpeg: string | Uint8Array | null =
          typeof rawJpeg === 'string' && rawJpeg.length > 0
            ? rawJpeg
            : rawJpeg instanceof Uint8Array
              ? rawJpeg
              : null
        if (
          jpeg === null ||
          typeof width !== 'number' ||
          typeof height !== 'number' ||
          width <= 0 ||
          height <= 0
        ) {
          return null
        }
        // R14: the main window covers the selected area (or the screen) — a
        // stale host answers without the flag, which reads as false.
        return { jpeg, width, height, occluded: result['occluded'] === true }
      } catch {
        // No Screen Recording permission, a stale preload, a user server — the screen
        // source reads as unavailable and the interface offers the fallbacks.
        return null
      }
    },

    async selectRegion(): Promise<Region | null> {
      if (app === null) return null
      try {
        const result = await app.request({ method: SELECT_REGION_METHOD, params: {} }, LOOSE_RESULT, {
          timeout: LONG_TIMEOUT_MS,
        })
        const raw: unknown = result['region']
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
        const rect = raw as Record<string, unknown>
        const { x, y, w, h } = rect
        if (![x, y, w, h].every((value) => typeof value === 'number' && Number.isFinite(value))) return null
        return { x: x as number, y: y as number, w: w as number, h: h as number }
      } catch {
        // Esc, a click on blank space, a denial, a stale host — all read as
        // cancelled, leaving the App's own region untouched.
        return null
      }
    },

    async hideForCapture(hidden: boolean): Promise<void> {
      if (app === null) return
      try {
        await app.request({ method: HIDE_FOR_CAPTURE_METHOD, params: { hidden } }, LOOSE_RESULT, {
          timeout: LONG_TIMEOUT_MS,
        })
      } catch {
        // A refused hide or restore stays silent (R14): the interface never
        // blocks on it — frames keep answering and the alert keeps its state.
      }
    },

    async tellAssistant(text: string): Promise<void> {
      if (app === null) throw new Error('bridge is not connected')
      const result = await app.sendMessage({ role: 'user', content: [{ type: 'text', text }] })
      if (result.isError === true) throw new Error('message denied by user')
    },

    attach(instance: App): void {
      app = instance
      instance.addEventListener('toolinput', params => {
        if (recordedInput === null) recordedInput = params.arguments ?? {}
        publishInitial()
      })
      instance.addEventListener('toolresult', params => {
        if (recordedResult === null) recordedResult = mapToolResult(params)
        publishInitial()
      })
      instance.addEventListener('hostcontextchanged', params => {
        applyContext(params)
      })
    },

    markConnected(): void {
      if (client.ready) return
      if (app !== null) {
        const context = app.getHostContext()
        const toolInfo = context?.toolInfo?.tool?.name
        hostToolName = typeof toolInfo === 'string' ? toolInfo : null
        applyContext(context)
        client.canPickPath = declares(app, PICK_PATH_METHOD)
        client.canCaptureFrame = declares(app, CAPTURE_FRAME_METHOD)
        client.canSelectRegion = declares(app, SELECT_REGION_METHOD)
      }
      client.ready = true
      publishInitial()
      onChange?.()
    },
  }

  return client
}
