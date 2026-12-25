// IPC channel names (spec S-20「IPC 通道表」). Main process and preload share
// this module verbatim; the sandboxed preload build value-imports only this
// file (no zod, no Node), so the preload module graph stays free of runtime
// dependencies.

export const IPC_CHANNELS = {
  bootstrap: 'platform:bootstrap',
  pickFiles: 'platform:pickFiles',
  pickDirectory: 'platform:pickDirectory',
  pickFilePath: 'platform:pickFilePath',
  captureFrame: 'platform:captureFrame',
  // specs/qrsync R11 (2026-12-22 revision): the region picker flow. The first
  // two are renderer→main invokes from the main window; `regionSelected` is the
  // dedicated event channel only the picker overlay's webContents may send on
  // (the main process checks `event.sender` against the overlay window).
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

/** Every channel name, including the two M→R push channels. */
export type IpcChannelName = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS]

/** Renderer→main invoke channels (`ipcMain.handle`). */
export type IpcInvokeChannel = Exclude<
  IpcChannelName,
  | typeof IPC_CHANNELS.updateState
  | typeof IPC_CHANNELS.backendState
  | typeof IPC_CHANNELS.regionSelected
>

/** Main→renderer push channels (`webContents.send`). */
export type IpcPushChannel = typeof IPC_CHANNELS.updateState | typeof IPC_CHANNELS.backendState

/**
 * Overlay→main event channel (`ipcMain.on`, specs/qrsync R11): not an invoke
 * (the overlay needs no reply) and not registered through the app-origin
 * invoke registry — it is bound by the region picker while its overlay is
 * open, and every event's `sender` is checked against the overlay window.
 */
export type IpcOverlayChannel = typeof IPC_CHANNELS.regionSelected
