import type { ZodType } from 'zod'

import { IPC_CHANNELS } from '../ipc-channels.js'
import {
  assertHttpUrl,
  AdjustZoomRequestSchema,
  BootstrapRequestSchema,
  CapabilitiesRequestSchema,
  CopyImageRequestSchema,
  CopyTextRequestSchema,
  CaptureFrameRequestSchema,
  HideForCaptureRequestSchema,
  IpcError,
  NotifyRequestSchema,
  OpenDevToolsRequestSchema,
  OpenExternalRequestSchema,
  PickDirectoryRequestSchema,
  PickFilePathRequestSchema,
  PickFilesRequestSchema,
  ProxyTestRequestSchema,
  RevealInFolderRequestSchema,
  RestartBackendRequestSchema,
  SelectRegionRequestSchema,
  SetDesktopSettingsRequestSchema,
  SetPowerSaveBlockedRequestSchema,
  SetUnreadCountRequestSchema,
  UpdateCheckRequestSchema,
  WindowControlRequestSchema,
  type AdjustZoomRequest,
  type AdjustZoomResponse,
  type BootstrapResponse,
  type CaptureFrameRequest,
  type CaptureFrameResponse,
  type CapabilitiesResponse,
  type EmptyIpcResponse,
  type HideForCaptureRequest,
  type IpcResult,
  type NotifyRequest,
  type OpenExternalRequest,
  type PickDirectoryRequest,
  type PickDirectoryResponse,
  type PickFilePathRequest,
  type PickFilePathResponse,
  type PickFilesRequest,
  type PickFilesResponse,
  type ProxyTestResponse,
  type SelectRegionResponse,
  type RevealInFolderRequest,
  type SetDesktopSettingsRequest,
  type SetPowerSaveBlockedRequest,
  type SetUnreadCountRequest,
  type UpdateStatusPayload,
  type WindowControlRequest,
} from '../ipc-contracts.js'

// Typed IPC layer (spec S-20「IPC 通道表」): one strict Zod schema per invoke
// channel. The registry is pure and testable — the Electron-specific parts
// (`ipcMain.handle`, `event.senderFrame`) enter only through `registerIpcHandlers`,
// which checks the sender origin (R12, E5) before any payload is parsed.

/** The one service object the channel handlers talk to; built by the entry. */
export interface ChannelDeps {
  bootstrap(): BootstrapResponse
  pickFiles(input: PickFilesRequest): Promise<PickFilesResponse>
  pickDirectory(input: PickDirectoryRequest): Promise<PickDirectoryResponse>
  pickFilePath(input: PickFilePathRequest): Promise<PickFilePathResponse>
  captureFrame(input: CaptureFrameRequest): Promise<CaptureFrameResponse>
  selectRegion(input: Record<string, never>): Promise<SelectRegionResponse>
  hideForCapture(input: HideForCaptureRequest): Promise<EmptyIpcResponse>
  openExternal(input: OpenExternalRequest): Promise<{ ok: true }>
  revealInFolder(input: RevealInFolderRequest): Promise<{ revealed: boolean }>
  copyText(input: { text: string }): Promise<EmptyIpcResponse>
  copyImage(input: { pngBase64: string }): Promise<EmptyIpcResponse>
  notify(input: NotifyRequest): Promise<EmptyIpcResponse>
  windowControl(input: WindowControlRequest): Promise<EmptyIpcResponse>
  restartBackend(input: Record<string, never>): Promise<EmptyIpcResponse>
  updateCheck(input: Record<string, never>): Promise<UpdateStatusPayload>
  capabilities(input: Record<string, never>): CapabilitiesResponse
  setUnreadCount(input: SetUnreadCountRequest): Promise<EmptyIpcResponse>
  adjustZoom(input: AdjustZoomRequest): Promise<AdjustZoomResponse>
  setDesktopSettings(input: SetDesktopSettingsRequest): Promise<EmptyIpcResponse>
  setPowerSaveBlocked(input: SetPowerSaveBlockedRequest): Promise<EmptyIpcResponse>
  proxyTest(input: Record<string, never>): Promise<ProxyTestResponse>
  openDevTools(input: Record<string, never>): Promise<EmptyIpcResponse>
}

export interface ChannelEntry {
  schema: ZodType<unknown>
  run(input: unknown): Promise<unknown> | unknown
}

export type ChannelRegistry = ReadonlyMap<string, ChannelEntry>

/** Binds a schema to its handler; parsed input is narrowed by the schema. */
function channel<I>(schema: ZodType<I>, run: (input: I) => Promise<unknown> | unknown): ChannelEntry {
  return {
    schema,
    run: (input: unknown) => run(input as I),
  }
}

/**
 * Builds the invoke-channel table. Payload validation happens in
 * `invokeChannel`; `openExternal` additionally enforces the http/https
 * whitelist before the handler is ever reached (R10, E6).
 */
export function createChannelRegistry(deps: ChannelDeps): ChannelRegistry {
  const entries = new Map<string, ChannelEntry>()
  const add = (name: string, entry: ChannelEntry): void => {
    entries.set(name, entry)
  }
  add(IPC_CHANNELS.bootstrap, channel(BootstrapRequestSchema, () => deps.bootstrap()))
  add(IPC_CHANNELS.pickFiles, channel(PickFilesRequestSchema, (input) => deps.pickFiles(input)))
  add(
    IPC_CHANNELS.pickDirectory,
    channel(PickDirectoryRequestSchema, (input) => deps.pickDirectory(input)),
  )
  add(
    IPC_CHANNELS.pickFilePath,
    channel(PickFilePathRequestSchema, (input) => deps.pickFilePath(input)),
  )
  add(IPC_CHANNELS.captureFrame, channel(CaptureFrameRequestSchema, (input) => deps.captureFrame(input)))
  add(IPC_CHANNELS.selectRegion, channel(SelectRegionRequestSchema, (input) => deps.selectRegion(input)))
  add(IPC_CHANNELS.hideForCapture, channel(HideForCaptureRequestSchema, (input) => deps.hideForCapture(input)))
  add(
    IPC_CHANNELS.openExternal,
    channel(OpenExternalRequestSchema, (input) => {
      assertHttpUrl(input.url)
      return deps.openExternal(input)
    }),
  )
  add(
    IPC_CHANNELS.revealInFolder,
    channel(RevealInFolderRequestSchema, (input) => deps.revealInFolder(input)),
  )
  add(IPC_CHANNELS.copyText, channel(CopyTextRequestSchema, (input) => deps.copyText(input)))
  add(IPC_CHANNELS.copyImage, channel(CopyImageRequestSchema, (input) => deps.copyImage(input)))
  add(IPC_CHANNELS.notify, channel(NotifyRequestSchema, (input) => deps.notify(input)))
  add(
    IPC_CHANNELS.windowControl,
    channel(WindowControlRequestSchema, (input) => deps.windowControl(input)),
  )
  add(
    IPC_CHANNELS.restartBackend,
    channel(RestartBackendRequestSchema, (input) => deps.restartBackend(input)),
  )
  add(IPC_CHANNELS.updateCheck, channel(UpdateCheckRequestSchema, (input) => deps.updateCheck(input)))
  add(
    IPC_CHANNELS.capabilities,
    channel(CapabilitiesRequestSchema, (input) => deps.capabilities(input)),
  )
  add(
    IPC_CHANNELS.setUnreadCount,
    channel(SetUnreadCountRequestSchema, (input) => deps.setUnreadCount(input)),
  )
  add(IPC_CHANNELS.adjustZoom, channel(AdjustZoomRequestSchema, (input) => deps.adjustZoom(input)))
  add(
    IPC_CHANNELS.setDesktopSettings,
    channel(SetDesktopSettingsRequestSchema, (input) => deps.setDesktopSettings(input)),
  )
  add(
    IPC_CHANNELS.setPowerSaveBlocked,
    channel(SetPowerSaveBlockedRequestSchema, (input) => deps.setPowerSaveBlocked(input)),
  )
  add(IPC_CHANNELS.proxyTest, channel(ProxyTestRequestSchema, () => deps.proxyTest({})))
  add(IPC_CHANNELS.openDevTools, channel(OpenDevToolsRequestSchema, () => deps.openDevTools({})))
  return entries
}

const ok = (data: unknown): IpcResult<unknown> => ({ ok: true, data })
const err = (code: string, message: string): IpcResult<unknown> => ({
  ok: false,
  error: { code, message },
})

/**
 * Validates the payload against the channel schema, then runs the handler.
 * Unknown channels, schema mismatches (`INVALID_PARAMS`) and handler failures
 * (`IpcError` codes, else `INTERNAL_ERROR`) all answer as structured errors
 * (R12, E4).
 */
export async function invokeChannel(
  registry: ChannelRegistry,
  name: string,
  payload: unknown,
): Promise<IpcResult<unknown>> {
  const entry = registry.get(name)
  if (entry === undefined) return err('UNKNOWN_CHANNEL', `unknown channel ${JSON.stringify(name)}`)
  const parsed = entry.schema.safeParse(payload)
  if (!parsed.success) {
    return err(
      'INVALID_PARAMS',
      `invalid payload for ${JSON.stringify(name)}: ${JSON.stringify(parsed.error.message)}`,
    )
  }
  try {
    return ok(await entry.run(parsed.data))
  } catch (error) {
    if (error instanceof IpcError) return err(error.code, error.message)
    const message = error instanceof Error ? error.message : String(error)
    return err('INTERNAL_ERROR', message)
  }
}

/** The slice of Electron's `ipcMain`/`IpcMainEvent` this module touches. */
export interface IpcEventLike {
  senderFrame: { origin: string } | null
}

export interface IpcMainLike {
  handle(
    channel: string,
    handler: (event: IpcEventLike, payload: unknown) => Promise<IpcResult<unknown>>,
  ): void
}

/**
 * Registers every invoke channel on `ipcMain`. Each handler first checks that
 * the sender frame origin is the app origin — anything else is rejected
 * untouched, with a warn log (R12, E5) — and only then parses and runs.
 * Push channels (`updateState`, `backendState`) are never registered here.
 */
export function registerIpcHandlers(
  ipc: IpcMainLike,
  registry: ChannelRegistry,
  getAllowedOrigin: () => string,
  log: (line: string) => void = (line) => {
    console.warn(line)
  },
): void {
  for (const name of registry.keys()) {
    ipc.handle(name, async (event, payload) => {
      const origin = event.senderFrame?.origin ?? null
      if (origin !== getAllowedOrigin()) {
        log(`rejected invoke on ${JSON.stringify(name)} from forbidden origin ${origin === null ? '<null>' : JSON.stringify(origin)}`)
        return err('FORBIDDEN_ORIGIN', 'invoke origin is not the app origin')
      }
      return invokeChannel(registry, name, payload)
    })
  }
}
