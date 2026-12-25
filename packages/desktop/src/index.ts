// Library entry (card R3.2): the renderer-facing surface of the desktop
// package — shared IPC contracts, channel names, and the `createDesktopPlatform`
// factory. The Electron main entry is `dist/main/index.js` (package.json
// `main`); the sandboxed preload build is `dist/preload-cjs/preload/index.js`.
// Nothing here imports Electron, so bundling this module into a renderer is
// safe.

export { IPC_CHANNELS, type IpcChannelName, type IpcInvokeChannel, type IpcPushChannel } from './ipc-channels.js'

export {
  BackendStatePayloadSchema,
  BootstrapRequestSchema,
  CapabilitiesRequestSchema,
  CopyImageRequestSchema,
  CopyTextRequestSchema,
  CaptureFrameRegionSchema,
  CaptureFrameRequestSchema,
  HideForCaptureRequestSchema,
  IpcError,
  NotifyRequestSchema,
  OpenExternalRequestSchema,
  PickDirectoryRequestSchema,
  PickFilesRequestSchema,
  RevealInFolderRequestSchema,
  RestartBackendRequestSchema,
  SelectRegionRequestSchema,
  SetUnreadCountRequestSchema,
  UpdateCheckRequestSchema,
  WindowControlRequestSchema,
  assertHttpUrl,
} from './ipc-contracts.js'

export type {
  BackendStatePayload,
  BootstrapRequest,
  BootstrapResponse,
  CapabilitiesRequest,
  CapabilitiesResponse,
  CopyImageRequest,
  CopyTextRequest,
  CaptureFrameRegion,
  CaptureFrameRequest,
  CaptureFrameResponse,
  EmptyIpcResponse,
  HideForCaptureRequest,
  IpcErrorPayload,
  IpcResult,
  InfiniaDesktopBridge,
  NotifyRequest,
  OpenExternalRequest,
  OpenExternalResponse,
  PickedFilePayload,
  PickDirectoryRequest,
  PickDirectoryResponse,
  PickFilesRequest,
  PickFilesResponse,
  RevealInFolderRequest,
  RevealInFolderResponse,
  RestartBackendRequest,
  SelectRegionResponse,
  SetUnreadCountRequest,
  UpdateCheckRequest,
  UpdateStatusPayload,
  WindowControlRequest,
} from './ipc-contracts.js'

export { createDesktopPlatform, getInfiniaDesktopBridge } from './platform/desktop-platform.js'
