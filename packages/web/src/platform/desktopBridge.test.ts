// Desktop platform injection (frontend plan F7.1/F7.2, spec S-20「preload 暴露
// 形状」): the structural bridge type must stay aligned with the preload
// contract, `window.infiniaDesktop` detection degrades to null in the
// browser, and `createDesktopPlatformFromBridge` maps every Platform method
// onto the matching bridge call. The alignment test reads the contract file's
// *text* (no import of @infinia/v2-desktop — web never depends on desktop).
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UpdateStatus } from '@infinia/v2-protocol'

import {
  captureFrameAvailable,
  createDesktopPlatformFromBridge,
  DESKTOP_BRIDGE_METHODS,
  DESKTOP_CORE_BRIDGE_METHODS,
  DESKTOP_EXTRA_BRIDGE_METHODS,
  getDesktopBridge,
  hideForCaptureAvailable,
  missingBridgeMethods,
  nativePathPickerAvailable,
  reportMissingBridgeMethods,
  selectRegionAvailable,
  type DesktopCapabilities,
  type InfiniaDesktopBridge,
} from './desktopBridge.js'

// vitest runs with the package directory as cwd; the contract sits one level
// up in the sibling desktop package (read as text, never imported).
const CONTRACT_PATH = resolve(process.cwd(), '../desktop/src/ipc-contracts.ts')

afterEach(() => {
  delete (window as { infiniaDesktop?: unknown }).infiniaDesktop
})

/** A recording bridge whose methods resolve with benign values. */
function fakeBridge(): InfiniaDesktopBridge {
  const resolved = () => vi.fn(() => Promise.resolve())
  return {
    bootstrap: vi.fn(() => Promise.resolve({ token: 'tok', port: 53123, pid: 4242 })),
    pickFiles: vi.fn(() => Promise.resolve([])),
    pickDirectory: vi.fn(() => Promise.resolve(null)),
    pickFilePath: vi.fn(() => Promise.resolve('/tmp/report.xlsx')),
    captureFrame: vi.fn(() =>
      Promise.resolve({ jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), width: 1280, height: 720, occluded: false }),
    ),
    selectRegion: vi.fn(() => Promise.resolve(null)),
    hideForCapture: vi.fn(() => Promise.resolve(undefined)),
    openExternal: resolved(),
    revealInFolder: vi.fn(() => Promise.resolve(true)),
    copyImageToClipboard: resolved(),
    copyText: resolved(),
    notify: resolved(),
    windowControls: vi.fn(() => ({
      minimize: resolved(),
      maximize: resolved(),
      close: resolved(),
    })),
    restartBackend: resolved(),
    updateCheck: vi.fn(() =>
      Promise.resolve<UpdateStatus>({ currentVersion: '1.0.0', status: 'idle' }),
    ),
    capabilities: vi.fn((): DesktopCapabilities => ({
      desktop: true,
      systemNotifications: true,
      updates: true,
    })),
    setUnreadCount: resolved(),
    setDesktopSettings: resolved(),
    setPowerSaveBlocked: resolved(),
    proxyTest: vi.fn(() => Promise.resolve({ ok: true, status: 200 })),
    openDevTools: resolved(),
    onUpdateState: vi.fn(() => () => {}),
    onBackendState: vi.fn(() => () => {}),
    adjustZoom: vi.fn(() => Promise.resolve(1)),
  }
}

describe('bridge surface alignment', () => {
  it('matches the InfiniaDesktopBridge method names in the preload contract', () => {
    const source = readFileSync(CONTRACT_PATH, 'utf8')
    const start = source.indexOf('export interface InfiniaDesktopBridge {')
    expect(start).toBeGreaterThan(-1)
    const end = source.indexOf('\n}', start)
    expect(end).toBeGreaterThan(start)
    const block = source.slice(start, end)
    const contractMethods = [...block.matchAll(/^  ([A-Za-z][A-Za-z0-9]*)\(/gm)].map((m) => m[1]!)
    expect(contractMethods.length).toBeGreaterThan(0)
    // The contract declares card R9.9's pickFilePath between the core methods
    // while the canonical list appends the extras — compare order-insensitively.
    expect([...contractMethods].sort()).toEqual([...DESKTOP_BRIDGE_METHODS].sort())
    expect(new Set(contractMethods).size).toBe(contractMethods.length)
  })

  it('carries the window zoom control (card U19 — Cherry app.adjust_zoom)', () => {
    // Fails on the pre-U19 bridge: no zoom method existed, so the settings
    // row painted CSS zoom on the document root instead of the window factor.
    expect(DESKTOP_BRIDGE_METHODS).toContain('adjustZoom')
  })

  it('carries the screen frame capture (specs/qrsync R11, S-07 R30b)', () => {
    // Fails on a bridge without the qrsync capture extension: the MCP Apps
    // host would never declare `infinia/capture-frame`, and the App's
    // 「捕获屏幕区域」 source would be dead on the real desktop shell.
    expect(DESKTOP_BRIDGE_METHODS).toContain('captureFrame')
    expect(DESKTOP_EXTRA_BRIDGE_METHODS).toContain('captureFrame')
  })

  it('carries the region overlay and the capture window hiding (specs/qrsync R11 rev 2026-12-22)', () => {
    // Fails on a bridge without the revision's two new methods: the host
    // would never declare `infinia/select-region` / `infinia/hide-for-capture`,
    // so the App could not drag its region nor clear the occlusion banner.
    expect(DESKTOP_BRIDGE_METHODS).toContain('selectRegion')
    expect(DESKTOP_BRIDGE_METHODS).toContain('hideForCapture')
    expect(DESKTOP_EXTRA_BRIDGE_METHODS).toContain('selectRegion')
    expect(DESKTOP_EXTRA_BRIDGE_METHODS).toContain('hideForCapture')
  })
})

describe('getDesktopBridge', () => {
  it('returns null when the preload did not expose the bridge', () => {
    expect(getDesktopBridge()).toBeNull()
  })

  it('returns the bridge the preload exposed on window.infiniaDesktop', () => {
    const bridge = fakeBridge()
    ;(window as { infiniaDesktop?: unknown }).infiniaDesktop = bridge
    expect(getDesktopBridge()).toBe(bridge)
  })
})

// E233 (specs/desktop R27, card R7.1): the real desktop app shipped a stale
// preload build with 15 methods (no `adjustZoom`) and the renderer fell back
// to the browser platform, silently dropping every desktop adaptation.
// Detection therefore rests on the twelve core invoke methods only.
describe('desktop detection with a stale preload (E233, R27)', () => {
  /** The exact 15-method shape the real app had: full fake minus `adjustZoom`
   *  and minus the later `pickFilePath` (card R9.9). */
  function staleBridge(): InfiniaDesktopBridge {
    const bridge = fakeBridge()
    delete bridge.adjustZoom
    delete bridge.pickFilePath
    return bridge
  }

  it('treats a bridge with all core methods and no extras as the desktop shell', () => {
    const bridge = staleBridge()
    ;(window as { infiniaDesktop?: unknown }).infiniaDesktop = bridge
    const detected = getDesktopBridge()
    expect(detected).toBe(bridge)
    expect(createDesktopPlatformFromBridge(detected as InfiniaDesktopBridge).capabilities().desktop).toBe(true)
  })

  it('still returns null when a core method (capabilities) is missing', () => {
    const bridge = staleBridge()
    delete bridge.capabilities
    ;(window as { infiniaDesktop?: unknown }).infiniaDesktop = bridge
    expect(getDesktopBridge()).toBeNull()
  })

  it('keeps the core/extras split equal to the full method list', () => {
    expect(DESKTOP_CORE_BRIDGE_METHODS.length + DESKTOP_EXTRA_BRIDGE_METHODS.length).toBe(
      DESKTOP_BRIDGE_METHODS.length,
    )
    expect([...DESKTOP_CORE_BRIDGE_METHODS, ...DESKTOP_EXTRA_BRIDGE_METHODS]).toEqual([
      ...DESKTOP_BRIDGE_METHODS,
    ])
    expect(DESKTOP_CORE_BRIDGE_METHODS).not.toContain('adjustZoom')
    expect(DESKTOP_EXTRA_BRIDGE_METHODS).toContain('adjustZoom')
  })
})

describe('missingBridgeMethods / reportMissingBridgeMethods (E233, R27)', () => {
  it('lists the missing extras and reports them once with the rebuild hint', () => {
    const bridge = fakeBridge()
    delete bridge.adjustZoom
    delete bridge.onUpdateState
    expect(missingBridgeMethods(bridge)).toEqual(['adjustZoom', 'onUpdateState'])
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      reportMissingBridgeMethods(bridge)
      expect(error).toHaveBeenCalledTimes(1)
      const message = String(error.mock.calls[0]?.[0])
      expect(message).toContain('adjustZoom')
      expect(message).toContain('onUpdateState')
      expect(message).toContain('zoom relay')
      expect(message).toContain('update push')
      expect(message).toContain('corepack yarn workspace @infinia/v2-desktop run build')
    } finally {
      error.mockRestore()
    }
  })

  it('logs nothing when the bridge carries every extra', () => {
    const bridge = fakeBridge()
    expect(missingBridgeMethods(bridge)).toEqual([])
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      reportMissingBridgeMethods(bridge)
      expect(error).not.toHaveBeenCalled()
    } finally {
      error.mockRestore()
    }
  })
})

describe('createDesktopPlatformFromBridge', () => {
  it('maps capabilities straight through', () => {
    const bridge = fakeBridge()
    const platform = createDesktopPlatformFromBridge(bridge)
    expect(platform.capabilities()).toEqual({ desktop: true, systemNotifications: true, updates: true })
    expect(bridge.capabilities).toHaveBeenCalledTimes(1)
  })

  it('maps the clipboard, open and reveal methods onto their channels', async () => {
    const bridge = fakeBridge()
    const platform = createDesktopPlatformFromBridge(bridge)
    const blob = new Blob(['png'], { type: 'image/png' })
    await Promise.all([
      platform.copyText('hello'),
      platform.copyImageToClipboard(blob),
      platform.openExternal('https://example.com'),
      platform.revealInFolder('/logs'),
      platform.notify('标题', '正文'),
      platform.restartBackend(),
      platform.pickDirectory(),
    ])
    expect(bridge.copyText).toHaveBeenCalledWith('hello')
    expect(bridge.copyImageToClipboard).toHaveBeenCalledWith(blob)
    expect(bridge.openExternal).toHaveBeenCalledWith('https://example.com')
    expect(bridge.revealInFolder).toHaveBeenCalledWith('/logs')
    expect(bridge.notify).toHaveBeenCalledWith('标题', '正文')
    expect(bridge.restartBackend).toHaveBeenCalledTimes(1)
    expect(bridge.pickDirectory).toHaveBeenCalledTimes(1)
  })

  it('forwards pickFiles options and window controls', async () => {
    const bridge = fakeBridge()
    const platform = createDesktopPlatformFromBridge(bridge)
    await platform.pickFiles({ multiple: false, accept: ['image/png'] })
    expect(bridge.pickFiles).toHaveBeenCalledWith({ multiple: false, accept: ['image/png'] })
    await Promise.all([
      platform.windowControls().minimize(),
      platform.windowControls().maximize(),
      platform.windowControls().close(),
    ])
    expect(bridge.windowControls).toHaveBeenCalledTimes(3)
  })

  it('projects updateCheck onto the host updater projection (S-14 R29)', async () => {
    const bridge = fakeBridge()
    bridge.updateCheck = vi.fn(() =>
      Promise.resolve<UpdateStatus>({ currentVersion: '1.2.0', status: 'ready', latestVersion: '1.3.0' }),
    )
    const platform = createDesktopPlatformFromBridge(bridge)
    expect(await platform.checkForUpdate()).toEqual({ available: true, version: '1.3.0' })
    bridge.updateCheck = vi.fn(() =>
      Promise.resolve<UpdateStatus>({ currentVersion: '1.2.0', status: 'idle' }),
    )
    expect(await platform.checkForUpdate()).toEqual({ available: false })
  })
})

describe('pickFilePath (card R9.9, S-20 R27/R28)', () => {
  it('a bridge without pickFilePath is still the desktop; the picker degrades to null', async () => {
    const bridge = fakeBridge()
    delete bridge.pickFilePath
    ;(window as { infiniaDesktop?: unknown }).infiniaDesktop = bridge
    const detected = getDesktopBridge()
    expect(detected).toBe(bridge)
    expect(missingBridgeMethods(detected as InfiniaDesktopBridge)).toEqual(['pickFilePath'])
    expect(nativePathPickerAvailable()).toBe(false)
    const platform = createDesktopPlatformFromBridge(detected as InfiniaDesktopBridge)
    await expect(platform.pickFilePath()).resolves.toBeNull()
    await expect(platform.pickFilePath({ accept: ['.xlsx'] })).resolves.toBeNull()
  })

  it('with pickFilePath present the platform delegates the options verbatim', async () => {
    const bridge = fakeBridge()
    ;(window as { infiniaDesktop?: unknown }).infiniaDesktop = bridge
    expect(nativePathPickerAvailable()).toBe(true)
    const platform = createDesktopPlatformFromBridge(bridge)
    await expect(platform.pickFilePath({ accept: ['.xlsx'] })).resolves.toBe('/tmp/report.xlsx')
    expect(bridge.pickFilePath).toHaveBeenCalledWith({ accept: ['.xlsx'] })
    await expect(platform.pickFilePath()).resolves.toBe('/tmp/report.xlsx')
    expect(bridge.pickFilePath).toHaveBeenCalledTimes(2)
    // A cancelled picker resolves null, and null crosses unchanged.
    bridge.pickFilePath = vi.fn(() => Promise.resolve(null))
    await expect(platform.pickFilePath({ accept: ['.xlsx'] })).resolves.toBeNull()
    expect(bridge.pickFilePath).toHaveBeenCalledWith({ accept: ['.xlsx'] })
  })

  it('without a bridge at all there is no native path picker', () => {
    delete (window as { infiniaDesktop?: unknown }).infiniaDesktop
    expect(getDesktopBridge()).toBeNull()
    expect(nativePathPickerAvailable()).toBe(false)
  })
})

describe('captureFrame availability (specs/qrsync R11, S-07 R30b)', () => {
  it('a bridge without captureFrame is still the desktop; the capture degrades', () => {
    const bridge = fakeBridge()
    delete bridge.captureFrame
    ;(window as { infiniaDesktop?: unknown }).infiniaDesktop = bridge
    const detected = getDesktopBridge()
    expect(detected).toBe(bridge)
    expect(missingBridgeMethods(detected as InfiniaDesktopBridge)).toEqual(['captureFrame'])
    expect(captureFrameAvailable()).toBe(false)
  })

  it('with captureFrame present the host can serve `infinia/capture-frame`', () => {
    ;(window as { infiniaDesktop?: unknown }).infiniaDesktop = fakeBridge()
    expect(captureFrameAvailable()).toBe(true)
  })

  it('in the browser there is no capture either', () => {
    delete (window as { infiniaDesktop?: unknown }).infiniaDesktop
    expect(captureFrameAvailable()).toBe(false)
  })
})

describe('selectRegion / hideForCapture availability (specs/qrsync R11 rev 2026-12-22)', () => {
  it('a bridge without them is still the desktop; both extras degrade', () => {
    const bridge = fakeBridge()
    delete bridge.selectRegion
    delete bridge.hideForCapture
    ;(window as { infiniaDesktop?: unknown }).infiniaDesktop = bridge
    const detected = getDesktopBridge()
    expect(detected).toBe(bridge)
    expect(missingBridgeMethods(detected as InfiniaDesktopBridge)).toEqual(['selectRegion', 'hideForCapture'])
    expect(selectRegionAvailable()).toBe(false)
    expect(hideForCaptureAvailable()).toBe(false)
  })

  it('with them present the host can serve the two new extensions', () => {
    ;(window as { infiniaDesktop?: unknown }).infiniaDesktop = fakeBridge()
    expect(selectRegionAvailable()).toBe(true)
    expect(hideForCaptureAvailable()).toBe(true)
  })

  it('in the browser there is neither', () => {
    delete (window as { infiniaDesktop?: unknown }).infiniaDesktop
    expect(selectRegionAvailable()).toBe(false)
    expect(hideForCaptureAvailable()).toBe(false)
  })
})
