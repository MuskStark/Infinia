// Desktop platform injection (frontend plan F7.1, spec S-20「preload 暴露形
// 状」): declares the structural shape of `window.infiniaDesktop` (mirroring
// `packages/desktop/src/ipc-contracts.ts` read-only — web never depends on
// the desktop package), detects the bridge at runtime, and adapts it to the
// `Platform` port; the alignment test fails when the method lists drift.
import type { Platform, UpdateCheckResult, WindowControls } from '@infinia/v2-client'
import type { DesktopSettings, UpdateStatus } from '@infinia/v2-protocol'

/** `platform:bootstrap` response — one-time token, port and backend pid. */
export interface DesktopBootstrap {
  token: string
  port: number
  pid: number
}

/** `platform:capabilities` response; desktop is always true over the bridge. */
export interface DesktopCapabilities {
  desktop: true
  systemNotifications: boolean
  updates: boolean
}

/** `platform:backendState` push — the supervisor state machine. */
export interface DesktopBackendState {
  state: 'starting' | 'ready' | 'failed'
  message?: string
}

/** `platform:captureFrame` request region — normalized coordinates (specs/qrsync R11 rev 2026-12-22). */
export interface DesktopCaptureRegion {
  x: number
  y: number
  w: number
  h: number
}

/**
 * `platform:captureFrame` answer (specs/qrsync R11 rev 2026-12-22): the
 * display — or the requested region of it — as raw JPEG bytes (structured
 * clone carries `Uint8Array` over the bridge), with the answered pixel size
 * and whether the main window occluded the captured area (`occluded` is new
 * at the revision; a stale preload answering the old shape omits it and the
 * host reads that as `false`).
 */
export interface DesktopCaptureFrame {
  jpeg: Uint8Array
  width: number
  height: number
  occluded: boolean
}

/** `platform:updateState` push payload — the server-side UpdateStatus (S-14 R29). */
export type DesktopUpdateState = UpdateStatus

/**
 * The structural shape of `window.infiniaDesktop`; the alignment test pins
 * its method list to the contract text in the desktop package.
 */
export interface InfiniaDesktopBridge {
  bootstrap(): Promise<DesktopBootstrap>
  pickFiles(opts: { multiple: boolean; accept?: string[] }): Promise<File[]>
  pickDirectory(): Promise<string | null>
  // Card R9.9 (S-20 R27/R28): optional like the host extras — a preload built
  // before it shipped lacks it, and that must not turn the desktop into a browser.
  pickFilePath?(opts?: { accept?: string[] }): Promise<string | null>
  // specs/qrsync R11 (S-07 R30b, rev 2026-12-22): optional like the host
  // extras — a stale preload without them never declares the capture family
  // (`infinia/capture-frame`, `infinia/select-region`,
  // `infinia/hide-for-capture`) to an App. The region rides in the capture
  // request envelope; the overlay answers the dragged region normalized to
  // the primary display, null on cancel (E16f), and its promise stays
  // pending for as long as the user drags.
  captureFrame?(opts?: { region?: DesktopCaptureRegion }): Promise<DesktopCaptureFrame>
  selectRegion?(): Promise<DesktopCaptureRegion | null>
  hideForCapture?(hidden: boolean): Promise<void>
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
  updateCheck(): Promise<DesktopUpdateState>
  capabilities(): DesktopCapabilities
  // Host-only extras (F7.4 badge, U19 zoom relay, two push subscriptions,
  // and since specs/desktop R29 the desktop-shell settings push, the
  // power-save report, the proxy probe and the DevTools opener) — optional
  // since specs/desktop R27: a stale preload may lack any of them.
  setUnreadCount?(count: number): Promise<void>
  adjustZoom?(delta: number, reset?: boolean): Promise<number>
  setDesktopSettings?(settings: DesktopSettings): Promise<void>
  setPowerSaveBlocked?(busy: boolean): Promise<void>
  proxyTest?(): Promise<{ ok: boolean; status?: number; message?: string }>
  openDevTools?(): Promise<void>
  onUpdateState?(handler: (status: DesktopUpdateState) => void): () => void
  onBackendState?(handler: (state: DesktopBackendState) => void): () => void
}

/**
 * The methods every desktop shell exposes — S-20「接口」's invoke methods.
 * Their presence is what makes the renderer treat the host as the desktop
 * shell (specs/desktop R27): a bridge that lacks only host extras is still
 * the desktop.
 */
export const DESKTOP_CORE_BRIDGE_METHODS = [
  'bootstrap',
  'pickFiles',
  'pickDirectory',
  'openExternal',
  'revealInFolder',
  'copyImageToClipboard',
  'copyText',
  'notify',
  'windowControls',
  'restartBackend',
  'updateCheck',
  'capabilities',
] as const

/**
 * Invoke methods a preload built before they shipped may lack: card R9.9's
 * `pickFilePath` plus the host-only extras (F7.4 badge, U19 zoom relay, the
 * two push subscriptions). The platform must still be the desktop one, each
 * feature degrades, and `reportMissingBridgeMethods` names the gap once.
 */
export const DESKTOP_EXTRA_BRIDGE_METHODS = [
  'pickFilePath',
  'captureFrame',
  'selectRegion',
  'hideForCapture',
  'setUnreadCount',
  'adjustZoom',
  'setDesktopSettings',
  'setPowerSaveBlocked',
  'proxyTest',
  'openDevTools',
  'onUpdateState',
  'onBackendState',
] as const

/** The canonical full list; the alignment test compares it with the contract text. */
export const DESKTOP_BRIDGE_METHODS = [...DESKTOP_CORE_BRIDGE_METHODS, ...DESKTOP_EXTRA_BRIDGE_METHODS]

/** The host extras `bridge` lacks (empty when the preload is current, R27). */
export function missingBridgeMethods(bridge: InfiniaDesktopBridge): string[] {
  const candidate = bridge as Partial<InfiniaDesktopBridge>
  return DESKTOP_EXTRA_BRIDGE_METHODS.filter((method) => typeof candidate[method] !== 'function')
}

/** The feature a missing extra silently loses (R27's degradation report). */
const EXTRA_FEATURES: Record<string, string> = {
  pickFilePath: 'native file path picker',
  captureFrame: 'screen frame capture',
  selectRegion: 'screen region picker',
  hideForCapture: 'capture window hiding',
  setUnreadCount: 'dock/tray badge',
  adjustZoom: 'zoom relay',
  setDesktopSettings: 'desktop shell settings (tray/proxy/autostart)',
  setPowerSaveBlocked: 'prevent-sleep while busy',
  proxyTest: 'proxy connection test',
  openDevTools: 'developer tools entry',
  onUpdateState: 'update push',
  onBackendState: 'backend state push',
}

/** One `console.error` naming the gap and the fix; silent when current. */
export function reportMissingBridgeMethods(bridge: InfiniaDesktopBridge): void {
  const missing = missingBridgeMethods(bridge)
  if (missing.length === 0) return
  const features = missing.map((method) => EXTRA_FEATURES[method] ?? method)
  console.error(
    `[desktop] the preload bridge lacks ${missing.join(', ')} — rebuild the desktop package ` +
      `(corepack yarn workspace @infinia/v2-desktop run build); ${features.join(', ')} ` +
      `${features.length === 1 ? 'is' : 'are'} off until then`,
  )
}

/**
 * The preload-exposed bridge, or null in the browser; reading is cheap and
 * stable. Detection (specs/desktop R27, card R7.1) rests on the twelve core
 * invoke methods only: a preload built before an extra shipped still counts
 * as the desktop, and the extras degrade instead of the platform.
 */
export function getDesktopBridge(): InfiniaDesktopBridge | null {
  const candidate = (window as { infiniaDesktop?: unknown }).infiniaDesktop
  if (typeof candidate !== 'object' || candidate === null) return null
  const bridge = candidate as Partial<InfiniaDesktopBridge>
  for (const method of DESKTOP_CORE_BRIDGE_METHODS) {
    if (typeof bridge[method] !== 'function') return null
  }
  return candidate as InfiniaDesktopBridge
}

/** `platform:updateCheck` → S-14's UpdateCheckResult projection. */
function updateCheckResultOf(status: DesktopUpdateState): UpdateCheckResult {
  // 〔2026-12-13 补 · 发布卡〕 `available` (a newer version this build cannot
  // auto-install) counts as available too — the manual download info rides
  // the `platform:updateState` push, not this result.
  const available = status.status === 'downloading' || status.status === 'ready' || status.status === 'available'
  const result: UpdateCheckResult = { available }
  if (available && status.latestVersion !== undefined) result.version = status.latestVersion
  return result
}

/**
 * Adapts the preload bridge to the `Platform` port (F7.1), one method per
 * Platform member. The host-only extras stay on the bridge — consumers
 * read `getDesktopBridge()` directly.
 */
export function createDesktopPlatformFromBridge(bridge: InfiniaDesktopBridge): Platform {
  const controls = (): WindowControls => bridge.windowControls()
  return {
    pickFiles: (opts) => bridge.pickFiles(opts),
    pickDirectory: () => bridge.pickDirectory(),
    pickFilePath: (opts) => bridge.pickFilePath?.(opts) ?? Promise.resolve(null),
    openExternal: (url) => bridge.openExternal(url),
    revealInFolder: (path) => bridge.revealInFolder(path),
    copyImageToClipboard: (blob) => bridge.copyImageToClipboard(blob),
    copyText: (text) => bridge.copyText(text),
    notify: (title, body) => bridge.notify(title, body),
    windowControls: controls,
    restartBackend: () => bridge.restartBackend(),
    checkForUpdate: async () => updateCheckResultOf(await bridge.updateCheck()),
    capabilities: () => {
      const caps = bridge.capabilities()
      return { desktop: caps.desktop, systemNotifications: caps.systemNotifications, updates: caps.updates }
    },
  }
}

/**
 * Whether this host can open a native path picker (S-07 R30a, card R9.9):
 * the desktop platform, on a bridge that carries `pickFilePath`. The MCP
 * Apps host declares its `infinia/pick-path` extension only when this is
 * true, so a browser or a stale preload never offers the button.
 */
export function nativePathPickerAvailable(): boolean {
  const bridge = getDesktopBridge()
  return bridge !== null && typeof bridge.pickFilePath === 'function'
}

/**
 * Whether this host can grab a screen frame for an App (specs/qrsync R11,
 * S-07 R30b): the desktop platform, on a bridge that carries `captureFrame`.
 * The MCP Apps host declares its `infinia/capture-frame` extension only when
 * this is true.
 */
export function captureFrameAvailable(): boolean {
  const bridge = getDesktopBridge()
  return bridge !== null && typeof bridge.captureFrame === 'function'
}

/**
 * Whether this host can open the desktop's full-screen region overlay for an
 * App (specs/qrsync R11 rev 2026-12-22): the desktop platform, on a bridge
 * that carries `selectRegion`. The MCP Apps host declares its
 * `infinia/select-region` extension only when this is true.
 */
export function selectRegionAvailable(): boolean {
  const bridge = getDesktopBridge()
  return bridge !== null && typeof bridge.selectRegion === 'function'
}

/**
 * Whether this host can hide and restore the main window during a capture
 * (specs/qrsync R11 rev 2026-12-22): the desktop platform, on a bridge that
 * carries `hideForCapture`. The MCP Apps host declares its
 * `infinia/hide-for-capture` extension only when this is true.
 */
export function hideForCaptureAvailable(): boolean {
  const bridge = getDesktopBridge()
  return bridge !== null && typeof bridge.hideForCapture === 'function'
}
