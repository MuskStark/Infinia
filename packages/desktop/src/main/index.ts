import { app, autoUpdater, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, nativeImage, Notification, screen, shell, Tray } from 'electron'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'

import { IPC_CHANNELS } from '../ipc-channels.js'
import { IpcError, type BackendStatePayload, type UpdateStatusPayload } from '../ipc-contracts.js'
import { BackendSupervisor, DEFAULT_BACKEND_PORT } from './backend.js'
import { backendProxyEnvOf } from './desktop-settings.js'
import { DesktopSettingsRuntime } from './desktop-settings-runtime.js'
import { type LogicalRect } from './capture-frame.js'
import { createChannelRegistry, registerIpcHandlers, type ChannelDeps } from './ipc.js'
import { acceptToFilters, readPickedFiles } from './pickers.js'
import { capturePrimaryDisplayFrame } from './primary-capture.js'
import { overlayRegionListener, pickRegion, setMainWindowHidden } from './region-picker.js'
import { acquireSingleInstanceLock } from './single-instance.js'
import { applyTrayUnread, createTray } from './tray.js'
import { UpdateControlServer } from './update-control.js'
import { resolveUpdateFeedUrl } from './update-feed.js'
import { UpdateEngine } from './update-engine.js'
import { createManualUpdateAvailability } from './update-availability.js'
import { darwinBuildIsSigned } from './update-signing.js'
import { UpdateMonitor } from './update.js'
import { attachZoomReapply, createFileZoomStore, createZoomControl, type ZoomControl } from './zoom.js'
import { asPickerOverlay, attachCloseToTray, createMainWindow, createRegionOverlay, loadAppUrl } from './window.js'

// Application entry (R3.1 + R3.3): single instance → update control server →
// backend supervisor → main window → tray → typed IPC. All Electron/OS access
// lives in this wiring; the engine, the control server, the channel registry
// and the supervisor are pure and covered by unit tests.

// R18: the first check runs 30 s after launch, then every 6 hours.
const FIRST_CHECK_DELAY_MS = 30_000
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

let supervisor: BackendSupervisor | null = null
let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let monitor: UpdateMonitor | null = null
let controlServer: UpdateControlServer | null = null
// 〔2026-12-13 补 · 发布卡〕whether the updater is actually wired in this
// build (engine or manual availability). `capabilities().updates` answers
// from this — a feedless Windows NSIS build answers false instead of a
// check that could never find anything.
let updateSurfaces = false
let zoom: ZoomControl | null = null
let unreadCount = 0
let updateReady = false
let isQuitting = false
// R29 (specs/desktop): the desktop-shell settings runtime — the mirror and
// the live appliers live in desktop-settings-runtime.ts. The mirror read
// happens at module load, BEFORE `whenReady()`, so the hardware-acceleration
// switch answers in time (R29 ②: effective on the launch after the one that
// stored it).
const desktopRuntime = new DesktopSettingsRuntime({
  trayActions: () => ({
    onOpen: () => focusMainWindow(),
    onCheckUpdates: () => {
      void monitor
        ?.check()
        .then((status) => {
          if (status.status === 'idle') {
            showSystemNotification('Infinia is up to date', `version ${status.currentVersion}`)
          }
        })
        .catch(() => {})
    },
    onQuit: () => app.quit(),
  }),
  focusMainWindow,
})
if (desktopRuntime.readInitial().disableHardwareAcceleration) {
  app.disableHardwareAcceleration()
}

/** The host entry (R3.4): dev runs from the repo, packaged from `resources/`. */
function hostEntryPath(): string {
  if (app.isPackaged) {
    return join(process.resourcesPath, 'infinia-host', 'dist', 'main.js')
  }
  // Dev layout: this module is `packages/desktop/dist/main/index.js`, the
  // host bin is `apps/infinia/dist/main.js` (the `infinia` entry; `cli.js`
  // only exports). Resolved from this file rather than `app.getAppPath()`:
  // `electron .` and an IDE debugger that launches `index.js` directly give
  // different app roots, but both run this same module.
  return fileURLToPath(new URL('../../../../apps/infinia/dist/main.js', import.meta.url))
}

/** The carried web bundle inside the packaged host (R6 loads the served app). */
function packagedWebDir(): string | undefined {
  return app.isPackaged ? join(process.resourcesPath, 'infinia-host', 'web', 'dist') : undefined
}

/**
 * The desktop updater wiring, or `{}` where the updater stays off: dev
 * builds (R15), Linux (R17) and any build without a resolved feed
 * (更新源文件节). On macOS the capability check (〔2026-12-13 补 · 发布卡〕)
 * splits the paths: a signed build drives the Squirrel.Mac engine, whose own
 * enforcement fails a feed artifact whose signature does not match (R16,
 * E11); an UNSIGNED build never starts the auto-install it cannot finish —
 * it gets the manual availability checker that projects `available` with the
 * version, notes and download URL instead. Windows keeps the engine shape
 * for its future Squirrel backend (R15); the NSIS builds this repo produces
 * carry no update feed, so the updater stays disabled there.
 */
async function wireUpdater(): Promise<{ engine?: UpdateEngine; availability?: ReturnType<typeof createManualUpdateAvailability> }> {
  if (!app.isPackaged || process.platform === 'linux') return {}
  const feedUrl = resolveUpdateFeedUrl({
    env: process.env,
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
  })
  if (feedUrl === null) return {}
  const currentVersion = app.getVersion()
  if (process.platform === 'darwin') {
    const signed = await darwinBuildIsSigned({ platform: process.platform, execPath: process.execPath })
    if (!signed) {
      return { availability: createManualUpdateAvailability({ feedUrl, currentVersion }) }
    }
  }
  return { engine: new UpdateEngine({ updater: autoUpdater, feedUrl, currentVersion }) }
}

/**
 * `INFINIA_HOST_INSPECT_PORT` (development only): a loopback port where the
 * host child opens a Node inspector so an IDE can attach to it. Ignored for
 * packaged builds and for anything but an integer in 1–65535.
 */
function hostInspectPort(): number | undefined {
  if (app.isPackaged) return undefined
  const raw = process.env.INFINIA_HOST_INSPECT_PORT
  if (raw === undefined || !/^\d+$/.test(raw)) return undefined
  const port = Number(raw)
  return port >= 1 && port <= 65535 ? port : undefined
}

function backendUrl(port: number): string {
  return `http://127.0.0.1:${port}/`
}

function allowedOrigin(): string {
  return `http://127.0.0.1:${supervisor?.port ?? DEFAULT_BACKEND_PORT}`
}

function focusMainWindow(): void {
  if (mainWindow === null || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

/** The main window's logical bounds — null without a live, visible, un-minimized window. */
function mainWindowBounds(): LogicalRect | null {
  const live = mainWindow !== null && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized()
  return live && mainWindow !== null ? mainWindow.getBounds() : null
}

function pushBackendState(event: BackendStatePayload): void {
  if (mainWindow === null || mainWindow.isDestroyed()) return
  mainWindow.webContents.send(IPC_CHANNELS.backendState, event)
}

function pushUpdateState(status: UpdateStatusPayload): void {
  if (mainWindow === null || mainWindow.isDestroyed()) return
  mainWindow.webContents.send(IPC_CHANNELS.updateState, status)
}

function showSystemNotification(title: string, body?: string): void {
  if (!Notification.isSupported()) return
  const notification = new Notification({ title, ...(body === undefined ? {} : { body }) })
  // R21: clicking a notification shows and focuses the main window.
  notification.on('click', () => focusMainWindow())
  notification.show()
}

function applyUnreadSurfaces(): void {
  // R20: macOS → Dock badge (a ready update shows a dot when nothing is
  // unread; unread takes precedence). Windows/Linux → tray tooltip; an icon
  // overlay additionally needs the badge icon asset (TODO, card R3.4).
  if (process.platform === 'darwin' && app.dock !== undefined) {
    const badge = unreadCount > 0 ? String(unreadCount) : updateReady ? '•' : ''
    app.dock.setBadge(badge)
  }
  if (tray !== null) applyTrayUnread(tray, unreadCount, updateReady)
}

function watchUpdateState(): void {
  if (monitor === null) return
  monitor.onState((status) => {
    pushUpdateState(status)
    const ready = status.status === 'ready'
    if (ready !== updateReady) {
      updateReady = ready
      applyUnreadSurfaces()
    }
  })
}

function scheduleUpdateChecks(): void {
  if (monitor === null) return
  const checkRef = monitor
  const timer = setTimeout(() => {
    void checkRef.check().catch(() => undefined)
    const interval = setInterval(() => {
      void checkRef.check().catch(() => undefined)
    }, CHECK_INTERVAL_MS)
    // The interval never outlives the app process.
    interval.unref?.()
  }, FIRST_CHECK_DELAY_MS)
  timer.unref?.()
}

function buildChannelDeps(): ChannelDeps {
  if (supervisor === null || monitor === null) throw new Error('entry not booted yet')
  const supervisorRef = supervisor
  const monitorRef = monitor
  return {
    bootstrap: () => ({
      token: supervisorRef.token ?? '',
      port: supervisorRef.port ?? 0,
      pid: supervisorRef.pid ?? 0,
    }),

    pickFiles: async (input) => {
      const result = await dialog.showOpenDialog({
        properties: input.multiple ? ['openFile', 'multiSelections'] : ['openFile'],
        ...(acceptToFilters(input.accept).length > 0
          ? { filters: acceptToFilters(input.accept) }
          : {}),
      })
      if (result.canceled || result.filePaths.length === 0) return { files: [] }
      // Size-capped read (MAX_PICKED_FILE_BYTES): an oversized file answers
      // the structured error FILE_TOO_LARGE.
      return { files: await readPickedFiles(result.filePaths) }
    },

    pickDirectory: async () => {
      const result = await dialog.showOpenDialog({ properties: ['openDirectory'] })
      if (result.canceled || result.filePaths.length === 0) return { path: null }
      return { path: result.filePaths[0] ?? null }
    },

    pickFilePath: async (input) => {
      // Card R9.9 (S-20 R28): a single file, and only its path — unlike
      // `pickFiles`, nothing is read.
      const result = await dialog.showOpenDialog({
        properties: ['openFile'],
        ...(acceptToFilters(input.accept).length > 0
          ? { filters: acceptToFilters(input.accept) }
          : {}),
      })
      if (result.canceled || result.filePaths.length === 0) return { path: null }
      return { path: result.filePaths[0] ?? null }
    },

    // specs/qrsync R11 (2026-12-22 revision): one JPEG frame of the primary
    // display — or of a normalized region of it — as raw bytes over IPC,
    // with the E16e occlusion verdict for the main window.
    captureFrame: (input) =>
      capturePrimaryDisplayFrame({ region: input.region, windowBounds: mainWindowBounds() }),

    // R11 (E16f): the full-screen region picker — hide → settle → grab →
    // overlay drag → restore; null = cancelled. The overlay reports over the
    // dedicated channel; only its own webContents is accepted.
    selectRegion: async () => {
      const target = mainWindow
      if (target === null || target.isDestroyed()) {
        throw new IpcError('CAPTURE_FAILED', 'region selection failed: the main window is gone')
      }
      return {
        region: await pickRegion({
          mainWindow: target,
          displayBounds: () => screen.getPrimaryDisplay().bounds,
          captureFrame: async () => ({
            jpeg: (await capturePrimaryDisplayFrame({ windowBounds: null })).jpeg,
          }),
          createOverlay: () => asPickerOverlay(createRegionOverlay()),
          listenForRegion: (sender, handler) =>
            overlayRegionListener(ipcMain, IPC_CHANNELS.regionSelected, sender, handler),
        }),
      }
    },

    // R11 (E16g): hide / restore the main window while the App captures.
    hideForCapture: async (input) => {
      setMainWindowHidden(mainWindow, input.hidden)
      return {}
    },

    openExternal: async (input) => {
      await shell.openExternal(input.url)
      return { ok: true }
    },

    revealInFolder: async (input) => {
      if (!existsSync(input.path)) return { revealed: false }
      shell.showItemInFolder(input.path)
      return { revealed: true }
    },

    copyText: async (input) => {
      // Electron 45 clipboard: async, W3C-shaped.
      await clipboard.writeText(input.text)
      return {}
    },

    copyImage: async (input) => {
      const bytes = Buffer.from(input.pngBase64, 'base64')
      if (nativeImage.createFromBuffer(bytes).isEmpty()) {
        throw new IpcError('INVALID_PARAMS', 'pngBase64 did not decode to a valid image')
      }
      await clipboard.write([
        new ClipboardItem({ 'image/png': new Blob([bytes], { type: 'image/png' }) }),
      ])
      return {}
    },

    notify: async (input) => {
      showSystemNotification(input.title, input.body)
      return {}
    },

    // R29: desktop-shell settings push → mirror + live re-apply; power-save
    // report; the proxy probe rides the default session (i.e. its proxy);
    // devtools is developer-mode gated in the page, the channel just opens.
    setDesktopSettings: async (input) => {
      desktopRuntime.apply(input)
      return {}
    },

    setPowerSaveBlocked: async (input) => {
      desktopRuntime.setTurnBusy(input.busy)
      return {}
    },

    proxyTest: () => desktopRuntime.proxyTest(),

    openDevTools: async () => {
      if (mainWindow === null || mainWindow.isDestroyed()) return {}
      desktopRuntime.openDevTools(mainWindow)
      return {}
    },

    windowControl: async (input) => {
      if (mainWindow === null || mainWindow.isDestroyed()) return {}
      if (input.action === 'minimize') mainWindow.minimize()
      if (input.action === 'maximize') {
        // S-20 R24 (card U15): the renderer title band's double click reuses
        // this action, so it toggles like a native title-bar double click —
        // restore when maximized, maximize otherwise.
        if (mainWindow.isMaximized()) mainWindow.unmaximize()
        else mainWindow.maximize()
      }
      if (input.action === 'close') mainWindow.close()
      return {}
    },

    restartBackend: async () => {
      await supervisorRef.restart()
      if (mainWindow !== null && !mainWindow.isDestroyed() && supervisorRef.port !== null) {
        await loadAppUrl(mainWindow, backendUrl(supervisorRef.port))
      }
      return {}
    },

    updateCheck: async () => monitorRef.check(),

    capabilities: () => ({
      desktop: true,
      systemNotifications: Notification.isSupported(),
      // 〔2026-12-13 改 · 发布卡〕 the honest answer: true only when this
      // build actually wired an updater (specs/desktop R15 修订). Linux and
      // a feedless Windows NSIS build answer false; a manual-availability
      // macOS build answers true (Check works, Download works).
      updates: updateSurfaces,
    }),

    setUnreadCount: async (input) => {
      unreadCount = input.count
      applyUnreadSurfaces()
      return {}
    },

    // R25 (card U19): the main process owns the factor — clamp, persist and
    // apply to every window; the renderer displays the answer.
    adjustZoom: async (input) => {
      if (zoom === null) throw new Error('entry not booted yet')
      return zoom.adjust(input, BrowserWindow.getAllWindows())
    },
  }
}

async function boot(): Promise<void> {
  const { engine, availability } = await wireUpdater()
  updateSurfaces = engine !== undefined || availability !== undefined
  monitor = new UpdateMonitor({
    currentVersion: app.getVersion(),
    ...(engine === undefined ? {} : { engine }),
    ...(availability === undefined ? {} : { availability }),
  })
  watchUpdateState()
  scheduleUpdateChecks()

  // The update bridge pipe (更新桥的进程间通道): loopback-only, random token,
  // handed to the host child through the environment. Started only when the
  // real autoUpdater engine exists — the manual availability mode has no
  // download/install to bridge (the Download button opens the browser), and
  // a disabled updater never advertises a pipe.
  if (engine !== undefined) {
    controlServer = new UpdateControlServer({ handlers: monitor.controlHandlers() })
    await controlServer.start()
  }

  const webDir = packagedWebDir()
  const inspectPort = hostInspectPort()
  supervisor = new BackendSupervisor({
    launch: {
      entryPath: hostEntryPath(),
      web: true,
      ...(webDir === undefined ? {} : { webDir }),
      ...(controlServer === null ? {} : { desktopPipe: controlServer.pipeUrl }),
      ...(inspectPort === undefined ? {} : { inspectPort }),
      // R29 ④: the proxy group reaches the host's Node fetch through env —
      // recomputed here so every (re)start carries the current group.
      extraEnv: backendProxyEnvOf(desktopRuntime.readInitial()),
    },
  })
  supervisor.onState((event) => {
    pushBackendState(event)
    // Startup line for the terminal or IDE run console. The address is
    // repeated here because IDE consoles drop output emitted before their
    // debugger attaches, which is exactly when the host child prints its own
    // startup lines.
    if (event.state === 'ready') {
      const port = supervisor?.port ?? DEFAULT_BACKEND_PORT
      console.log(`infinia-desktop: backend ready on http://127.0.0.1:${port}`)
    }
    // R4: after ready a child exit is announced with a system notification.
    if (event.state === 'failed' && event.message?.startsWith('backend exited') === true) {
      showSystemNotification('Backend exited', event.message)
    }
  })
  try {
    await supervisor.start()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    showSystemNotification('Infinia backend failed to start', message)
  }
  // R25 (card U19): the persisted window zoom factor — applied at window
  // creation (webPreferences + first paint) and re-applied on the resize /
  // restore / in-page-navigation events where Electron drops it. The
  // settings route lives in the same BrowserWindow as the main shell, so one
  // factor covers both windows the web app renders.
  zoom = createZoomControl({ store: createFileZoomStore(join(app.getPath('userData'), 'zoom.json')) })
  // R6 〔2026-12-13 补〕: launch-to-tray — with the tray present the first
  // window of the session stays hidden until the tray's 打开 Infinia shows it.
  const startToTray =
    desktopRuntime.readInitial().trayEnabled && desktopRuntime.readInitial().launchToTray
  // R2 〔2026-12-30 补 · 安全审查〕: the window URL and the IPC origin anchor
  // come from the VERIFIED supervisor state only — a launch that never proved
  // our child opens no window and registers no IPC, so whatever holds the
  // port never receives the preload bridge; the tray keeps the quit path.
  if (supervisor.state === 'ready') {
    mainWindow = createMainWindow({
      url: backendUrl(supervisor.port ?? DEFAULT_BACKEND_PORT),
      zoomFactor: zoom.current(),
      startHidden: startToTray,
    })
    attachZoomReapply(mainWindow, () => zoom?.current() ?? 1, { linux: process.platform === 'linux' })
    attachCloseToTray(mainWindow, () => desktopRuntime.readInitial(), () => isQuitting)
  }
  // R29 ①: boot-time application of the mirror (tray presence, login item,
  // session proxy, global shortcut) — the renderer push re-applies and heals.
  // Applied on the failure path too, so the tray's 退出 stays reachable.
  desktopRuntime.apply(desktopRuntime.readInitial())
  tray = desktopRuntime.tray
  if (supervisor.state === 'ready') {
    registerIpcHandlers(ipcMain, createChannelRegistry(buildChannelDeps()), allowedOrigin)
  }
}

const gotLock = acquireSingleInstanceLock(() => focusMainWindow())
if (!gotLock) {
  // E3: the second instance exits immediately with code 0.
  app.quit()
} else {
  void app.whenReady().then(() => boot())
  // R6: with the window really closed (not hidden to a tray) the app quits.
  // Close-to-tray keeps a hidden window, so this only fires on a real quit.
  app.on('window-all-closed', () => {
    app.quit()
  })
  app.on('before-quit', () => {
    isQuitting = true
    desktopRuntime.dispose()
    void supervisor?.stop()
    void controlServer?.stop()
  })
}
