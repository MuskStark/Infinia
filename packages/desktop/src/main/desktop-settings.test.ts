import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { DEFAULT_DESKTOP_SETTINGS, type DesktopSettings } from '@infinia/v2-protocol'

import {
  backendProxyEnvOf,
  createFileDesktopSettingsStore,
  globalShortcutAcceleratorOf,
  isPrivateHost,
  parseDesktopSettings,
  sessionProxyOf,
} from './desktop-settings.js'

// Specs/desktop R29 + specs/settings R37 (E23): the ext.desktop merge,
// the proxy/accelerator derivations and the file mirror.

describe('parseDesktopSettings (R29 ①, specs/settings R37)', () => {
  it('reads a missing group as the defaults', () => {
    expect(parseDesktopSettings(undefined)).toEqual(DEFAULT_DESKTOP_SETTINGS)
    expect(parseDesktopSettings('nope')).toEqual(DEFAULT_DESKTOP_SETTINGS)
    expect(parseDesktopSettings(null)).toEqual(DEFAULT_DESKTOP_SETTINGS)
    expect(parseDesktopSettings([1])).toEqual(DEFAULT_DESKTOP_SETTINGS)
  })

  it('keeps valid fields and defaults the mistyped ones, field by field', () => {
    const merged = parseDesktopSettings({
      trayEnabled: false,
      launchOnBoot: 'yes', // mistyped → default false
      proxyMode: 'direct', // out of enum → default 'system'
      proxyServer: '127.0.0.1:7890',
      preventSleepWhenBusy: true,
      unknownKey: 1, // ignored
    })
    expect(merged.trayEnabled).toBe(false)
    expect(merged.launchOnBoot).toBe(false)
    expect(merged.proxyMode).toBe('system')
    expect(merged.proxyServer).toBe('127.0.0.1:7890')
    expect(merged.preventSleepWhenBusy).toBe(true)
    expect(merged.trayOnClose).toBe(true)
  })
})

describe('createFileDesktopSettingsStore (R29 ①)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'infinia-desktop-settings-'))

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('round-trips a written group and heals a corrupt file', () => {
    const path = join(dir, 'desktop-settings.json')
    const store = createFileDesktopSettingsStore(path)
    const next: DesktopSettings = { ...DEFAULT_DESKTOP_SETTINGS, trayEnabled: false, showAppKey: 'd' }
    store.write(next)
    expect(createFileDesktopSettingsStore(path).read()).toEqual(next)
    writeFileSync(path, '{broken', 'utf8')
    expect(createFileDesktopSettingsStore(path).read()).toEqual(DEFAULT_DESKTOP_SETTINGS)
  })

  it('a missing file reads as the defaults', () => {
    const store = createFileDesktopSettingsStore(join(dir, 'absent.json'))
    expect(store.read()).toEqual(DEFAULT_DESKTOP_SETTINGS)
  })
})

describe('sessionProxyOf (R29 ④)', () => {
  it('maps the three modes; custom without a server leaves the session alone', () => {
    expect(sessionProxyOf({ ...DEFAULT_DESKTOP_SETTINGS, proxyMode: 'system' })).toEqual({ mode: 'system' })
    expect(sessionProxyOf({ ...DEFAULT_DESKTOP_SETTINGS, proxyMode: 'none' })).toEqual({ mode: 'direct' })
    expect(
      sessionProxyOf({ ...DEFAULT_DESKTOP_SETTINGS, proxyMode: 'custom', proxyServer: '127.0.0.1:7890' }),
    ).toEqual({ mode: 'fixed_servers', proxyRules: '127.0.0.1:7890' })
    expect(sessionProxyOf({ ...DEFAULT_DESKTOP_SETTINGS, proxyMode: 'custom', proxyServer: '  ' })).toBeNull()
  })
})

describe('isPrivateHost (specs/http tools/search row, R37)', () => {
  it('flags loopback, RFC1918, link-local, .local and bare hostnames', () => {
    for (const host of ['localhost', 'searx.lan', 'searx.local', '127.0.0.1', '10.1.2.3', '172.16.0.9', '172.31.255.1', '192.168.1.4', '169.254.10.2', 'searx', '::1']) {
      expect(isPrivateHost(host)).toBe(true)
    }
  })

  it('passes public hosts (and non-IPv4 lookalikes)', () => {
    for (const host of ['searx.example.org', 'search.company.io', '11.0.0.1', '172.32.0.1', '192.169.1.4']) {
      expect(isPrivateHost(host)).toBe(false)
    }
  })
})

describe('globalShortcutAcceleratorOf (R29 ⑥)', () => {
  it('builds CommandOrControl accelerators from one key character', () => {
    expect(globalShortcutAcceleratorOf('d')).toBe('CommandOrControl+D')
    expect(globalShortcutAcceleratorOf('D')).toBe('CommandOrControl+D')
    expect(globalShortcutAcceleratorOf(',')).toBe('CommandOrControl+,')
    expect(globalShortcutAcceleratorOf('7')).toBe('CommandOrControl+7')
  })

  it('rejects unbound, empty and multi-character keys', () => {
    expect(globalShortcutAcceleratorOf('')).toBeNull()
    expect(globalShortcutAcceleratorOf('  ')).toBeNull()
    expect(globalShortcutAcceleratorOf('ctrl+d')).toBeNull()
    expect(globalShortcutAcceleratorOf('F12')).toBeNull()
  })
})

describe('backendProxyEnvOf (R29 ④)', () => {
  it('custom mode exports the standard proxy variables for the Node child', () => {
    const env = backendProxyEnvOf({ ...DEFAULT_DESKTOP_SETTINGS, proxyMode: 'custom', proxyServer: '127.0.0.1:7890' })
    expect(env.NODE_USE_ENV_PROXY).toBe('1')
    expect(env.HTTP_PROXY).toBe('http://127.0.0.1:7890')
    expect(env.HTTPS_PROXY).toBe('http://127.0.0.1:7890')
    expect(env.NO_PROXY).toBe('127.0.0.1,localhost')
  })

  it('keeps an http:// prefix the user typed and ignores an empty server', () => {
    expect(
      backendProxyEnvOf({ ...DEFAULT_DESKTOP_SETTINGS, proxyMode: 'custom', proxyServer: 'http://proxy.lan:3128' })
        .HTTPS_PROXY,
    ).toBe('http://proxy.lan:3128')
    expect(backendProxyEnvOf({ ...DEFAULT_DESKTOP_SETTINGS, proxyMode: 'custom', proxyServer: '' })).toEqual({})
  })

  it('none mode blocks an inherited proxy; system mode exports nothing', () => {
    expect(backendProxyEnvOf({ ...DEFAULT_DESKTOP_SETTINGS, proxyMode: 'none' })).toEqual({ NO_PROXY: '*' })
    expect(backendProxyEnvOf(DEFAULT_DESKTOP_SETTINGS)).toEqual({})
  })
})
