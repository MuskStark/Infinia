import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Tray } from 'electron'

import { DEFAULT_DESKTOP_SETTINGS, type DesktopSettings } from '@infinia/v2-protocol'

/**
 * The Electron half of `ext.desktop` (specs/desktop R29, specs/settings R37):
 * every live applier of `DesktopSettingsRuntime`, against a recorded stand-in
 * for the Electron modules.
 */
const electron = vi.hoisted(() => {
  const state = {
    loginItems: [] as boolean[],
    traysCreated: 0,
    traysDestroyed: 0,
    shortcuts: [] as string[],
    proxies: [] as unknown[],
    powerStarts: 0,
    powerStops: 0,
    focuses: 0,
  }
  return {
    state,
    app: {
      setLoginItemSettings: (options: { openAtLogin: boolean }) => {
        state.loginItems.push(options.openAtLogin)
      },
      getPath: () => '/unused',
    },
    Tray: class {},
    globalShortcut: {
      register: (accelerator: string) => {
        state.shortcuts.push(`+${accelerator}`)
        return true
      },
      unregister: (accelerator: string) => {
        state.shortcuts.push(`-${accelerator}`)
      },
    },
    powerSaveBlocker: {
      start: () => {
        state.powerStarts += 1
        return 7
      },
      stop: () => {
        state.powerStops += 1
      },
    },
    session: {
      defaultSession: {
        setProxy: async (config: unknown) => {
          state.proxies.push(config)
        },
      },
    },
    net: { fetch: async () => new Response() },
  }
})

vi.mock('electron', () => electron)

import { DesktopSettingsRuntime } from './desktop-settings-runtime.js'

const roots: string[] = []

beforeEach(() => {
  electron.state.loginItems = []
  electron.state.traysCreated = 0
  electron.state.traysDestroyed = 0
  electron.state.shortcuts = []
  electron.state.proxies = []
  electron.state.powerStarts = 0
  electron.state.powerStops = 0
  electron.state.focuses = 0
})

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop()
    if (root !== undefined) rmSync(root, { recursive: true, force: true })
  }
})

function build(initial: Partial<DesktopSettings> = {}): DesktopSettingsRuntime {
  const dir = mkdtempSync(join(tmpdir(), 'infinia-desktop-runtime-'))
  roots.push(dir)
  return new DesktopSettingsRuntime({
    store: {
      read: () => ({ ...DEFAULT_DESKTOP_SETTINGS, ...initial }),
      write: () => {},
    },
    trayActions: () => ({ onOpen: noop, onCheckUpdates: noop, onQuit: noop }),
    focusMainWindow: () => {
      electron.state.focuses += 1
    },
    createTray: () => {
      electron.state.traysCreated += 1
      return { destroy: () => void (electron.state.traysDestroyed += 1) } as unknown as Tray
    },
    log: noop,
  })
}

function noop(): void {}

function settings(patch: Partial<DesktopSettings>): DesktopSettings {
  return { ...DEFAULT_DESKTOP_SETTINGS, ...patch }
}

describe('DesktopSettingsRuntime (specs/desktop R29)', () => {
  it('a boot push with the group unchanged never touches the login item (E29a)', () => {
    const runtime = build()
    runtime.apply(settings({}))
    expect(electron.state.loginItems).toEqual([])
    // The switch itself registers and unregisters the login item.
    runtime.apply(settings({ launchOnBoot: true }))
    runtime.apply(settings({ launchOnBoot: true }))
    runtime.apply(settings({ launchOnBoot: false }))
    expect(electron.state.loginItems).toEqual([true, false])
  })

  it('the tray follows trayEnabled and is created once', () => {
    const runtime = build()
    runtime.apply(settings({ trayEnabled: true }))
    runtime.apply(settings({ trayEnabled: true }))
    expect(electron.state.traysCreated).toBe(1)
    expect(runtime.tray).not.toBeNull()
    runtime.apply(settings({ trayEnabled: false }))
    expect(electron.state.traysDestroyed).toBe(1)
    expect(runtime.tray).toBeNull()
    runtime.apply(settings({ trayEnabled: true }))
    expect(electron.state.traysCreated).toBe(2)
  })

  it('the 显示应用 shortcut follows its switch and key; dispose unregisters it', () => {
    const runtime = build()
    runtime.apply(settings({ showAppEnabled: false, showAppKey: 'j' }))
    expect(electron.state.shortcuts).toEqual([])
    runtime.apply(settings({ showAppEnabled: true, showAppKey: 'j' }))
    expect(electron.state.shortcuts).toEqual(['+CommandOrControl+J'])
    // A taken key is reported and leaves nothing registered.
    runtime.apply(settings({ showAppEnabled: true, showAppKey: 'k' }))
    expect(electron.state.shortcuts.slice(1)).toEqual(['-CommandOrControl+J', '+CommandOrControl+K'])
    runtime.dispose()
    expect(electron.state.shortcuts.at(-1)).toBe('-CommandOrControl+K')
    // A second dispose is harmless.
    runtime.dispose()
    expect(electron.state.shortcuts).toHaveLength(4)
  })

  it('the session proxy follows the mode; an empty custom server leaves it untouched', () => {
    const runtime = build()
    runtime.apply(settings({ proxyMode: 'system' }))
    runtime.apply(settings({ proxyMode: 'none' }))
    runtime.apply(settings({ proxyMode: 'custom', proxyServer: '127.0.0.1:7890' }))
    runtime.apply(settings({ proxyMode: 'custom', proxyServer: '' }))
    expect(electron.state.proxies).toEqual([
      { mode: 'system' },
      { mode: 'direct' },
      { mode: 'fixed_servers', proxyRules: '127.0.0.1:7890' },
    ])
  })

  it('the power-save blocker runs only while a turn is busy and the switch is on', () => {
    const runtime = build()
    runtime.setTurnBusy(true)
    runtime.apply(settings({ preventSleepWhenBusy: true }))
    expect(electron.state.powerStarts).toBe(1)
    // Re-pushing the same group does not stack a second blocker.
    runtime.apply(settings({ preventSleepWhenBusy: true }))
    expect(electron.state.powerStarts).toBe(1)
    runtime.setTurnBusy(false)
    expect(electron.state.powerStops).toBe(1)
    runtime.setTurnBusy(true)
    expect(electron.state.powerStarts).toBe(2)
    runtime.apply(settings({ preventSleepWhenBusy: false }))
    expect(electron.state.powerStops).toBe(2)
  })

  it('readInitial answers the mirror before any push', () => {
    expect(build({ proxyMode: 'none' }).readInitial().proxyMode).toBe('none')
  })
})
