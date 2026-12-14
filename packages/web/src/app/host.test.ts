// §9.4「前端对齐真实宿主」acceptance: readHostBootstrap resolves the host's
// `window.__INFINIA__` injection — baseUrl/token win when present, the page
// origin and an empty token are the defaults without (or with a partial)
// injection, so a host-less page degrades to loopback dev. The desktop path
// (F7.1) resolves the same values through the preload `bootstrap` channel and
// injects the desktop platform into the registry before first render.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getPlatform, resetPlatform } from '@infinia/v2-client'

import {
  type DesktopCapabilities,
  type DesktopUpdateState,
  type InfiniaDesktopBridge,
} from '../platform/desktopBridge.js'
import { readHostBootstrap, resolveHostBootstrap } from './host.js'

const ORIGINAL = window.__INFINIA__

afterEach(() => {
  window.__INFINIA__ = ORIGINAL
  delete (window as { infiniaDesktop?: unknown }).infiniaDesktop
  resetPlatform()
})

function desktopBridge(): InfiniaDesktopBridge {
  const noop = vi.fn(() => Promise.resolve())
  return {
    bootstrap: vi.fn(() => Promise.resolve({ token: 'tok', port: 53123, pid: 4242 })),
    pickFiles: vi.fn(() => Promise.resolve([])),
    pickDirectory: vi.fn(() => Promise.resolve(null)),
    openExternal: noop,
    revealInFolder: vi.fn(() => Promise.resolve(true)),
    copyImageToClipboard: noop,
    copyText: noop,
    notify: noop,
    windowControls: vi.fn(() => ({ minimize: noop, maximize: noop, close: noop })),
    restartBackend: noop,
    updateCheck: vi.fn((): Promise<DesktopUpdateState> => Promise.resolve({ currentVersion: '1.0.0', status: 'idle' })),
    capabilities: vi.fn((): DesktopCapabilities => ({ desktop: true, systemNotifications: true, updates: true })),
    setUnreadCount: noop,
    adjustZoom: vi.fn(() => Promise.resolve(1)),
    onUpdateState: vi.fn(() => () => {}),
    onBackendState: vi.fn(() => () => {}),
  }
}

describe('readHostBootstrap', () => {
  it('falls back to the page origin and an empty token without an injection', () => {
    delete window.__INFINIA__
    expect(readHostBootstrap()).toEqual({ baseUrl: window.location.origin, token: '' })
  })

  it('prefers the injected baseUrl and token', () => {
    window.__INFINIA__ = { baseUrl: 'http://127.0.0.1:8787', token: 'host-token' }
    expect(readHostBootstrap()).toEqual({ baseUrl: 'http://127.0.0.1:8787', token: 'host-token' })
  })

  it('resolves a partial injection field by field', () => {
    window.__INFINIA__ = { token: 'host-token' }
    expect(readHostBootstrap()).toEqual({ baseUrl: window.location.origin, token: 'host-token' })
    window.__INFINIA__ = { baseUrl: 'http://127.0.0.1:8787' }
    expect(readHostBootstrap()).toEqual({ baseUrl: 'http://127.0.0.1:8787', token: '' })
  })

  // §9.4 browser walkthrough: the real host injects `baseUrl: ''` when the
  // window was opened without a server origin — an empty (or blank) string
  // must count as "not set", or `new URL('/api/v1/health', '')` throws and
  // the startup gate lands on the failure screen.
  it.each([[''], ['   '], ['\t']])('treats a blank injected baseUrl (%j) as unset', (blank) => {
    window.__INFINIA__ = { baseUrl: blank, token: 'host-token' }
    expect(readHostBootstrap()).toEqual({ baseUrl: window.location.origin, token: 'host-token' })
  })
})

describe('resolveHostBootstrap (desktop bridge)', () => {
  it('resolves token and port from the bootstrap channel, registers the desktop platform, and republishes the injection', async () => {
    delete window.__INFINIA__
    const bridge = desktopBridge()
    ;(window as { infiniaDesktop?: unknown }).infiniaDesktop = bridge
    const resolved = await resolveHostBootstrap()
    expect(resolved).toEqual({ baseUrl: 'http://127.0.0.1:53123', token: 'tok' })
    expect(bridge.bootstrap).toHaveBeenCalledTimes(1)
    // The desktop platform is registered before first render: getPlatform()
    // answers with the bridge-backed implementation, not the browser fallback.
    const platform = getPlatform()
    expect(platform.capabilities()).toEqual({ desktop: true, systemNotifications: true, updates: true })
    // pasteText rides the bridge, not the browser clipboard.
    await platform.copyText('hello')
    expect(bridge.copyText).toHaveBeenCalledWith('hello')
    // Every sync reader (XHR uploads, SSE seams, the startup gate) sees the
    // same values through the documented injection channel.
    expect(window.__INFINIA__).toEqual({ baseUrl: 'http://127.0.0.1:53123', token: 'tok' })
  })

  it('keeps the browser path untouched when no bridge is exposed', async () => {
    delete window.__INFINIA__
    window.__INFINIA__ = { baseUrl: 'http://127.0.0.1:8787', token: 'host-token' }
    const resolved = await resolveHostBootstrap()
    expect(resolved).toEqual({ baseUrl: 'http://127.0.0.1:8787', token: 'host-token' })
    // No injection rewrite, no platform registration.
    expect(getPlatform().capabilities().desktop).toBe(false)
  })
})
