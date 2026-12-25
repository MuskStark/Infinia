import { contextBridge, ipcRenderer } from 'electron'

import type {
  BackendStatePayload,
  BootstrapResponse,
  CapabilitiesResponse,
  CaptureFrameResponse,
  InfiniaDesktopBridge,
  IpcResult,
  PickDirectoryResponse,
  PickFilePathRequest,
  PickFilePathResponse,
  PickFilesRequest,
  PickFilesResponse,
  PickedFilePayload,
  ProxyTestResponse,
  SelectRegionResponse,
  RevealInFolderResponse,
  UpdateStatusPayload,
} from '../ipc-contracts.js'

// Sandboxed preload (spec S-20 R13, R14): exposes exactly the typed bridge
// surface under `window.infiniaDesktop` — one function per IPC channel plus
// the two push subscriptions. `ipcRenderer` itself, arbitrary channel access
// and any Node primitive never leave this file. The compiled output is
// CommonJS (`dist/preload-cjs/`) because sandboxed preloads cannot load ES
// modules, and the file is self-contained because the sandbox's `require`
// cannot load local modules at all — hence the channel table below mirrors
// `IPC_CHANNELS` (src/ipc-channels.ts) verbatim; the preload tests assert the
// two tables never drift. Push payloads are guarded structurally here instead
// of with runtime zod for the same reason (see the R14 note in the card
// report).

/** Mirrors `IPC_CHANNELS` (src/ipc-channels.ts) — kept in sync by tests. */
export const CHANNELS = {
  bootstrap: 'platform:bootstrap',
  pickFiles: 'platform:pickFiles',
  pickDirectory: 'platform:pickDirectory',
  pickFilePath: 'platform:pickFilePath',
  captureFrame: 'platform:captureFrame',
  selectRegion: 'platform:selectRegion',
  hideForCapture: 'platform:hideForCapture',
  regionSelected: 'platform:regionSelected',
  openExternal: 'platform:openExternal',
  revealInFolder: 'platform:revealInFolder',
  copyText: 'platform:copyText',
  copyImage: 'platform:copyImage',
  notify: 'platform:notify',
  windowControl: 'platform:windowControl',
  restartBackend: 'platform:restartBackend',
  updateCheck: 'platform:updateCheck',
  capabilities: 'platform:capabilities',
  setUnreadCount: 'platform:setUnreadCount',
  adjustZoom: 'platform:adjustZoom',
  setDesktopSettings: 'platform:setDesktopSettings',
  setPowerSaveBlocked: 'platform:setPowerSaveBlocked',
  proxyTest: 'platform:proxyTest',
  openDevTools: 'platform:openDevTools',
  updateState: 'platform:updateState',
  backendState: 'platform:backendState',
} as const

/** The slice of Electron's `ipcRenderer` this module uses (for tests). */
export interface IpcRendererLike {
  invoke(channel: string, payload?: unknown): Promise<unknown>
  on(channel: string, listener: (event: unknown, data: unknown) => void): void
  removeListener(channel: string, listener: (event: unknown, data: unknown) => void): void
}

/** The slice of Electron's `contextBridge` this module uses (for tests). */
export interface ContextBridgeLike {
  exposeInMainWorld(name: string, api: unknown): void
}

// ---------------------------------------------------------------------------
// Envelope unwrapping: every invoke answer is `{ok:true,data}` or
// `{ok:false,error:{code,message}}`; errors surface as rejections whose error
// object carries the code in `name` (R10/R12 structured errors).
// ---------------------------------------------------------------------------

function unwrap<T>(result: unknown, channel: string): T {
  if (typeof result !== 'object' || result === null || !('ok' in result)) {
    throw new Error(`malformed response from the main process on ${JSON.stringify(channel)}`)
  }
  const envelope = result as IpcResult<unknown>
  if (envelope.ok) return envelope.data as T
  const code = typeof envelope.error?.code === 'string' ? envelope.error.code : 'INTERNAL_ERROR'
  const message =
    typeof envelope.error?.message === 'string'
      ? envelope.error.message
      : `the main process rejected ${JSON.stringify(channel)}`
  // Structured error across the bridge: Electron's contextBridge copies only
  // `message` off a thrown Error (name and custom props are stripped), so the
  // IPC error code rides as a `CODE: message` prefix (R10/R12) and the
  // renderer can recover it with `/^([A-Z_]+): (.*)$/`.
  throw new Error(`${code}: ${message}`)
}

// ---------------------------------------------------------------------------
// Payload codecs (pickFiles → File, copyImage ← Blob) and push guards (R14:
// the callback only ever sees a well-formed payload; anything else is dropped).
// ---------------------------------------------------------------------------

function encodeBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let start = 0; start < bytes.length; start += chunkSize) {
    const chunk = bytes.subarray(start, start + chunkSize)
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary)
}

function decodeBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

/** Spec E8: preload assembles the picked entries into real `File` objects. */
function toFile(entry: PickedFilePayload): File {
  return new File([decodeBase64(entry.contentBase64)], entry.name, { type: entry.mediaType })
}

// 〔2026-12-13 补 · 发布卡〕 `available` = a newer version exists but this
// build cannot auto-install it (unsigned macOS build); the push carries
// `notes`/`downloadUrl` for the manual Download button.
const UPDATE_STATES = ['idle', 'checking', 'downloading', 'available', 'ready', 'failed'] as const

function isUpdateStatusPayload(value: unknown): value is UpdateStatusPayload {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as {
    currentVersion?: unknown
    latestVersion?: unknown
    status?: unknown
    progress?: unknown
    notes?: unknown
    downloadUrl?: unknown
  }
  if (typeof candidate.currentVersion !== 'string') return false
  if (
    typeof candidate.status !== 'string' ||
    !(UPDATE_STATES as readonly string[]).includes(candidate.status)
  ) {
    return false
  }
  if (candidate.latestVersion !== undefined && typeof candidate.latestVersion !== 'string') {
    return false
  }
  if (
    candidate.progress !== undefined &&
    (typeof candidate.progress !== 'number' || candidate.progress < 0 || candidate.progress > 100)
  ) {
    return false
  }
  if (candidate.notes !== undefined && typeof candidate.notes !== 'string') return false
  if (candidate.downloadUrl !== undefined && typeof candidate.downloadUrl !== 'string') return false
  return true
}

function isBackendStatePayload(value: unknown): value is BackendStatePayload {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as { state?: unknown; message?: unknown }
  if (
    candidate.state !== 'starting' &&
    candidate.state !== 'ready' &&
    candidate.state !== 'failed'
  ) {
    return false
  }
  return candidate.message === undefined || typeof candidate.message === 'string'
}

/**
 * One shared `ipcRenderer.on` per push channel regardless of how many
 * handlers subscribe (R14: 同一订阅重复注册不叠加); returns an unsubscribe
 * function, and the listener detaches when the last handler leaves.
 */
function createSubscription<T>(
  ipc: IpcRendererLike,
  channel: string,
  isValid: (value: unknown) => value is T,
): (handler: (data: T) => void) => () => void {
  const handlers = new Set<(data: T) => void>()
  let attached = false
  const dispatch = (_event: unknown, data: unknown): void => {
    if (!isValid(data)) return
    for (const handler of [...handlers]) handler(data)
  }
  return (handler) => {
    handlers.add(handler)
    if (!attached) {
      ipc.on(channel, dispatch)
      attached = true
    }
    return () => {
      handlers.delete(handler)
      if (handlers.size === 0 && attached) {
        ipc.removeListener(channel, dispatch)
        attached = false
      }
    }
  }
}

/**
 * Builds the typed bridge object. The entry point below passes Electron's
 * `ipcRenderer`; tests pass a fake implementing `IpcRendererLike`.
 */
export function createDesktopBridge(ipc: IpcRendererLike): InfiniaDesktopBridge {
  const call = async <T>(channel: string, payload?: unknown): Promise<T> =>
    unwrap<T>(await ipc.invoke(channel, payload), channel)
  const callEmpty = async (channel: string, payload?: unknown): Promise<void> => {
    await call<Record<string, never>>(channel, payload)
  }
  const subscribeUpdateState = createSubscription(ipc, CHANNELS.updateState, isUpdateStatusPayload)
  const subscribeBackendState = createSubscription(ipc, CHANNELS.backendState, isBackendStatePayload)
  return {
    bootstrap: () => call<BootstrapResponse>(CHANNELS.bootstrap, {}),
    pickFiles: async (opts: PickFilesRequest) => {
      const response = await call<PickFilesResponse>(CHANNELS.pickFiles, opts)
      return response.files.map(toFile)
    },
    pickDirectory: async () => {
      const response = await call<PickDirectoryResponse>(CHANNELS.pickDirectory, {})
      return response.path
    },
    pickFilePath: async (opts?: PickFilePathRequest) => {
      const response = await call<PickFilePathResponse>(CHANNELS.pickFilePath, opts ?? {})
      return response.path
    },
    captureFrame: (opts) => call<CaptureFrameResponse>(CHANNELS.captureFrame, opts ?? {}),
    // specs/qrsync R11: the region picker (null = cancelled) and the
    // hide/restore toggle for the App's own capture loop.
    selectRegion: async () => {
      const response = await call<SelectRegionResponse>(CHANNELS.selectRegion, {})
      return response.region
    },
    hideForCapture: async (hidden) => {
      await callEmpty(CHANNELS.hideForCapture, { hidden })
    },
    openExternal: async (url) => {
      await callEmpty(CHANNELS.openExternal, { url })
    },
    revealInFolder: async (path) => {
      const response = await call<RevealInFolderResponse>(CHANNELS.revealInFolder, { path })
      return response.revealed
    },
    copyImageToClipboard: async (blob) => {
      const bytes = new Uint8Array(await blob.arrayBuffer())
      await callEmpty(CHANNELS.copyImage, { pngBase64: encodeBase64(bytes) })
    },
    copyText: async (text) => {
      await callEmpty(CHANNELS.copyText, { text })
    },
    notify: async (title, body) => {
      await callEmpty(CHANNELS.notify, body === undefined ? { title } : { title, body })
    },
    windowControls: () => ({
      minimize: () => callEmpty(CHANNELS.windowControl, { action: 'minimize' }),
      maximize: () => callEmpty(CHANNELS.windowControl, { action: 'maximize' }),
      close: () => callEmpty(CHANNELS.windowControl, { action: 'close' }),
    }),
    restartBackend: () => callEmpty(CHANNELS.restartBackend, {}),
    updateCheck: () => call<UpdateStatusPayload>(CHANNELS.updateCheck, {}),
    // Sync by design (spec「preload 暴露形状」: answered from host knowledge;
    // the authoritative packaged check lives on the capabilities channel).
    capabilities: () => {
      const desktop: true = true
      const systemNotifications = true
      const updates = process.platform === 'darwin' || process.platform === 'win32'
      const response: CapabilitiesResponse = { desktop, systemNotifications, updates }
      return response
    },
    setUnreadCount: async (count) => {
      await callEmpty(CHANNELS.setUnreadCount, { count })
    },
    adjustZoom: async (delta, reset) => {
      // The main process answers with the effective factor after clamping
      // and persisting (R25, card U19 — Cherry's app.adjust_zoom contract).
      const resetPayload = reset === undefined ? {} : { reset }
      return await call<number>(CHANNELS.adjustZoom, { delta, ...resetPayload })
    },
    // Desktop-shell settings + power-save + probe + devtools (R29): thin
    // relays — the payloads are validated strictly in the main process.
    setDesktopSettings: async (settings) => {
      await callEmpty(CHANNELS.setDesktopSettings, settings)
    },
    setPowerSaveBlocked: async (busy) => {
      await callEmpty(CHANNELS.setPowerSaveBlocked, { busy })
    },
    proxyTest: () => call<ProxyTestResponse>(CHANNELS.proxyTest, {}),
    openDevTools: () => callEmpty(CHANNELS.openDevTools, {}),
    onUpdateState: (handler) => subscribeUpdateState(handler),
    onBackendState: (handler) => subscribeBackendState(handler),
  }
}

const bridge = createDesktopBridge(ipcRenderer)
contextBridge.exposeInMainWorld('infiniaDesktop', bridge)
