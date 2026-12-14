import { app, globalShortcut, net, powerSaveBlocker, session, Tray } from 'electron'
import { join } from 'node:path'


import {
  createFileDesktopSettingsStore,
  globalShortcutAcceleratorOf,
  sessionProxyOf,
} from './desktop-settings.js'
import type { DesktopSettingsStorePort } from './desktop-settings.js'
import type { ProxyTestResponse } from '../ipc-contracts.js'
import type { DesktopSettings } from '@infinia/v2-protocol'
import { createTray, type TrayActions } from './tray.js'

// Desktop-shell settings runtime (specs/desktop R29, specs/settings R37):
// the stateful Electron half of `ext.desktop` — the mirror store, the live
// appliers (tray presence, login item, session proxy, the OS-wide show-app
// shortcut, the power-save blocker) and the proxy probe. Split from
// `index.ts` for the 500-line rule; the entry wires the callbacks in and
// calls {@link DesktopSettingsRuntime.apply} on every renderer push.

/** Proxy probe budget (R29 ④). */
const PROXY_TEST_TIMEOUT_MS = 8_000
/** The neutral https endpoint the proxy probe fetches through the session. */
const PROXY_TEST_URL = 'https://www.baidu.com/'

export interface DesktopSettingsRuntimeDeps {
  /** The mirror store; defaults to the userData JSON file. */
  store?: DesktopSettingsStorePort | undefined
  /** Builds the tray menu actions (the entry owns focus/quit/update seams). */
  trayActions: () => TrayActions
  /** Shows and focuses the main window (the show-app shortcut's action). */
  focusMainWindow: () => void
  /** The tray factory (index.ts owns `createTray` wiring); tests may fake it. */
  createTray?: (actions: TrayActions) => Tray
  log?: (line: string) => void
}

export class DesktopSettingsRuntime {
  private readonly store: DesktopSettingsStorePort
  private readonly deps: Omit<DesktopSettingsRuntimeDeps, 'store'>
  private readonly createTrayFn: (actions: TrayActions) => Tray
  private readonly log: (line: string) => void
  private current: DesktopSettings
  tray: Tray | null = null
  private turnBusy = false
  private powerSaveId: number | null = null
  private registeredShowApp: string | null = null

  constructor(deps: DesktopSettingsRuntimeDeps) {
    this.deps = deps
    this.store =
      deps.store ??
      createFileDesktopSettingsStore(join(app.getPath('userData'), 'desktop-settings.json'))
    this.createTrayFn = deps.createTray ?? createTray
    this.log = deps.log ?? ((line) => console.warn(line))
    this.current = this.store.read()
  }

  /** The mirror's boot read — answers BEFORE `app.whenReady()` (R29 ②). */
  readInitial(): DesktopSettings {
    return this.current
  }

  /** R29 ②: the hardware-acceleration switch must run before app ready. */
  applyBootHardwareAcceleration(): void {
    if (this.current.disableHardwareAcceleration) app.disableHardwareAcceleration()
  }

  /**
   * R29 ①: persist the pushed group into the mirror and re-apply every live
   * part. Idempotent — the renderer pushes the whole group on boot too.
   */
  apply(next: DesktopSettings): void {
    const loginItemChanged = next.launchOnBoot !== this.current.launchOnBoot
    this.current = next
    this.store.write(next)
    // The login item follows the group live (R29 ③) — only when the switch
    // actually changed, so a boot with it off never touches the system item.
    if (loginItemChanged) app.setLoginItemSettings({ openAtLogin: next.launchOnBoot })
    this.syncTray()
    this.applySessionProxy()
    this.syncShowAppShortcut()
    this.syncPowerSave()
  }

  /** Holds or releases the power-save blocker per the group + busy state (R29 ⑤). */
  setTurnBusy(busy: boolean): void {
    this.turnBusy = busy
    this.syncPowerSave()
  }

  /** One probe request through the current session proxy (R29 ④). */
  async proxyTest(): Promise<ProxyTestResponse> {
    try {
      const response = await net.fetch(PROXY_TEST_URL, {
        signal: AbortSignal.timeout(PROXY_TEST_TIMEOUT_MS),
      })
      return { ok: response.status >= 200 && response.status < 500, status: response.status }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { ok: false, message: `probe failed: ${message}` }
    }
  }

  /** Opens the main window's DevTools (R29 ⑦, developer-mode gated in the page). */
  openDevTools(window: { webContents: { openDevTools(options?: { mode: string }): void } } | null): void {
    if (window === null) return
    window.webContents.openDevTools({ mode: 'detach' })
    this.log('infinia-desktop: devtools opened from the settings developer card')
  }

  /** Unregisters the global shortcut on quit (R29 ⑥ teardown). */
  dispose(): void {
    if (this.registeredShowApp !== null) globalShortcut.unregister(this.registeredShowApp)
    this.registeredShowApp = null
  }

  /** Creates or destroys the tray to match the group (R20 〔2026-12-13 补〕). */
  private syncTray(): void {
    if (this.current.trayEnabled && this.tray === null) {
      this.tray = this.createTrayFn(this.deps.trayActions())
    } else if (!this.current.trayEnabled && this.tray !== null) {
      this.tray.destroy()
      this.tray = null
    }
  }

  /** Applies the Chromium session proxy; `null` config = leave it untouched. */
  private applySessionProxy(): void {
    const config = sessionProxyOf(this.current)
    if (config === null) return
    void session.defaultSession.setProxy(config).catch(() => {})
  }

  private syncPowerSave(): void {
    const wanted = this.turnBusy && this.current.preventSleepWhenBusy
    if (wanted && this.powerSaveId === null) this.powerSaveId = powerSaveBlocker.start('prevent-app-suspension')
    if (!wanted && this.powerSaveId !== null) {
      powerSaveBlocker.stop(this.powerSaveId)
      this.powerSaveId = null
    }
  }

  /** Registers or unregisters the 显示应用 global shortcut (R29 ⑥). */
  private syncShowAppShortcut(): void {
    const accelerator = this.current.showAppEnabled
      ? globalShortcutAcceleratorOf(this.current.showAppKey)
      : null
    if (accelerator === this.registeredShowApp) return
    if (this.registeredShowApp !== null) globalShortcut.unregister(this.registeredShowApp)
    this.registeredShowApp = null
    if (accelerator === null) return
    const ok = globalShortcut.register(accelerator, () => this.deps.focusMainWindow())
    if (ok) this.registeredShowApp = accelerator
    else this.log(`infinia-desktop: global shortcut ${accelerator} could not be registered (already taken?)`)
  }
}
