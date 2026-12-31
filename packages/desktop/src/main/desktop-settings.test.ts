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

  // 〔2026-12-29 补 · 安全审查〕: the table covers every non-public range —
  // the same table the agent egress guard enforces (specs/store S-12 R2).
  it('flags the ranges the first table missed: CGNAT, benchmarking, IETF, multicast, reserved, 0/8', () => {
    for (const host of ['0.1.2.3', '100.64.0.1', '100.127.255.254', '198.18.0.5', '198.19.255.5', '192.0.0.9', '192.0.0.255', '224.0.0.1', '239.255.255.250', '240.0.0.1', '255.255.255.254']) {
      expect(isPrivateHost(host), host).toBe(true)
    }
    for (const host of ['100.63.255.255', '100.128.0.0', '198.17.255.255', '198.20.0.1', '192.0.1.1', '223.255.255.254']) {
      expect(isPrivateHost(host), host).toBe(false)
    }
  })

  it('flags the non-public IPv6 space, judging embedded IPv4 by its inner address', () => {
    for (const host of ['::', '[::]', 'fe80::1', '[fe80::]', 'fc00::abcd', 'fd12:3456:789a::1', 'fec0::5', '[::1]', '::ffff:127.0.0.1', '[::ffff:10.0.0.7]', '64:ff9b::7f00:0001']) {
      expect(isPrivateHost(host), host).toBe(true)
    }
    for (const host of ['2606:4700::1111', '[::ffff:1.2.3.4]', '64:ff9b::102:304']) {
      // NAT64 wrapping the public 1.2.3.4 stays reachable (S-12 R2).
      expect(isPrivateHost(host), host).toBe(false)
    }
  })

  it('fails closed on a malformed IPv4 lookalike', () => {
    expect(isPrivateHost('999.1.1.1')).toBe(true)
    expect(isPrivateHost('1.2.3.4.5')).toBe(false) // not an IP literal at all — a plain hostname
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
