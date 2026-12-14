import { BrowserWindow, shell } from 'electron'
import { fileURLToPath } from 'node:url'

import { windowOpenDecision } from './external-url.js'
import { mainWindowOptions } from './window-options.js'

// Main window (spec S-20 R6–R9, R26). The window loads the loopback URL the
// backend serves (the host injects the bootstrap token into the HTML), with
// the spec's security baseline: contextIsolation, no Node integration,
// sandbox, webSecurity; navigation is confined to the app origin (parsed with
// `URL`, never prefix-matched), window.open is always denied with http(s)
// handed to the system browser (the parsed-protocol policy of R10, shared
// with `platform:openExternal`), and permission requests are all denied.

export interface MainWindowOptions {
  /** The URL to load, e.g. `http://127.0.0.1:24058/`. */
  url: string
  /** Override for the compiled preload script path (tests / packaging). */
  preloadPath?: string
  /**
   * The persisted window zoom factor (R25, card U19): applied as the
   * webContents' initial zoom so the first paint already has the user's
   * scale. The re-application on resize/restore/navigation lives in
   * `attachZoomReapply` (main/zoom.ts), wired by the entry.
   */
  zoomFactor?: number
  /**
   * 启动时最小化到托盘 (specs/desktop R6 〔2026-12-13 补〕/ R29): skip the
   * ready-to-show auto-show so the session's first window stays hidden until
   * the tray's 打开 Infinia shows it. Only set when the tray is enabled.
   */
  startHidden?: boolean
}

/**
 * The compiled sandboxed preload. It is emitted as CommonJS into
 * `dist/preload-cjs/` (with a `{"type":"commonjs"}` marker written by the
 * build script) because sandboxed preloads cannot use ES modules.
 */
export function defaultPreloadPath(): string {
  return fileURLToPath(new URL('../preload-cjs/preload/index.js', import.meta.url))
}

export function createMainWindow(options: MainWindowOptions): BrowserWindow {
  const preloadPath = options.preloadPath ?? defaultPreloadPath()
  const windowOptions = mainWindowOptions({
    preloadPath,
    ...(options.zoomFactor === undefined ? {} : { zoomFactor: options.zoomFactor }),
  })
  const window = new BrowserWindow(windowOptions)
  if (options.startHidden !== true) {
    window.once('ready-to-show', () => {
      window.show()
    })
  }
  applySecurityPolicy(window, options.url)
  void window.loadURL(options.url).catch(() => {
    // A failed first load means the backend is not up; the backendState push
    // (and a later restartBackend + reload) drives the visible outcome.
  })
  return window
}

/**
 * Installs the navigation, window-open and permission guards (R8, R9).
 * `allowedOrigin` is derived from the URL the window actually loads, parsed
 * with `new URL(...).origin` — no string prefix comparison.
 */
export function applySecurityPolicy(window: BrowserWindow, appUrl: string): void {
  let allowedOrigin: string
  try {
    allowedOrigin = new URL(appUrl).origin
  } catch {
    throw new Error(`invalid app url: ${JSON.stringify(appUrl)}`)
  }
  const isAppOrigin = (url: string): boolean => {
    try {
      return new URL(url).origin === allowedOrigin
    } catch {
      return false
    }
  }
  window.webContents.on('will-navigate', (event, url) => {
    if (!isAppOrigin(url)) event.preventDefault()
  })
  window.webContents.setWindowOpenHandler(({ url }) => {
    // R8: every new window is denied; http(s) targets go to the system
    // browser — judged by the same guard as `platform:openExternal` (R10).
    const decision = windowOpenDecision(url)
    if (decision.openExternally !== null) {
      void shell.openExternal(decision.openExternally).catch(() => {})
    }
    return { action: decision.action }
  })
  // R9: the renderer needs no camera, microphone, geolocation or the
  // Notification API (system notifications come from the main process).
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false)
  })
}

/** Navigates an existing window to a new app URL (used after restartBackend). */
export async function loadAppUrl(window: BrowserWindow, url: string): Promise<void> {
  await window.loadURL(url).catch(() => {})
}
