import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { InfiniaDesktopBridge } from '../ipc-contracts.js'
import { IPC_CHANNELS } from '../ipc-channels.js'

// Preload surface test — no real Electron. The `electron` module is mocked so
// importing the preload module captures what it would hand to
// `contextBridge.exposeInMainWorld`, and a fake `ipcRenderer` records every
// invoke / subscription the bridge makes (R13: the exposed surface must
// correspond one-to-one to the channel table and never leak ipcRenderer).

const electron = vi.hoisted(() => {
  const state = {
    exposedName: '',
    exposedApi: null as unknown,
    invokeImpl: async (_channel: string, _payload?: unknown): Promise<unknown> => {
      throw new Error('invoke not stubbed')
    },
    listeners: new Map<string, Set<(event: unknown, data: unknown) => void>>(),
  }
  return state
})

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (name: string, api: unknown) => {
      electron.exposedName = name
      electron.exposedApi = api
    },
  },
  ipcRenderer: {
    invoke: (channel: string, payload?: unknown) => electron.invokeImpl(channel, payload),
    on: (channel: string, listener: (event: unknown, data: unknown) => void) => {
      let set = electron.listeners.get(channel)
      if (set === undefined) {
        set = new Set()
        electron.listeners.set(channel, set)
      }
      set.add(listener)
    },
    removeListener: (channel: string, listener: (event: unknown, data: unknown) => void) => {
      electron.listeners.get(channel)?.delete(listener)
    },
  },
}))

import { CHANNELS } from './index.js'

const EXPECTED_SURFACE = [
  'adjustZoom',
  'bootstrap',
  'capabilities',
  'captureFrame',
  'copyImageToClipboard',
  'copyText',
  'hideForCapture',
  'notify',
  'onBackendState',
  'onUpdateState',
  'openDevTools',
  'openExternal',
  'pickDirectory',
  'pickFilePath',
  'pickFiles',
  'proxyTest',
  'restartBackend',
  'revealInFolder',
  'selectRegion',
  'setDesktopSettings',
  'setPowerSaveBlocked',
  'setUnreadCount',
  'updateCheck',
  'windowControls',
].sort()

function bridge(): InfiniaDesktopBridge {
  if (typeof electron.exposedApi !== 'object' || electron.exposedApi === null) {
    throw new Error('preload did not expose the bridge')
  }
  return electron.exposedApi as InfiniaDesktopBridge
}

async function invokeReturns(channel: string, result: unknown): Promise<string[]> {
  const seen: string[] = []
  electron.invokeImpl = async (invokedChannel, payload) => {
    seen.push(`${invokedChannel}:${JSON.stringify(payload)}`)
    if (invokedChannel === channel) return result
    throw new Error(`unexpected channel ${invokedChannel}`)
  }
  return seen
}

const okData = (data: unknown): unknown => ({ ok: true, data })

beforeEach(() => {
  electron.invokeImpl = async () => {
    throw new Error('invoke not stubbed')
  }
})

describe('exposed surface (R13)', () => {
  it('exposes the bridge under `infiniaDesktop`', () => {
    expect(electron.exposedName).toBe('infiniaDesktop')
  })

  it('keeps the sandbox-local channel table in sync with the shared one', () => {
    expect(Object.values(CHANNELS).sort()).toEqual(Object.values(IPC_CHANNELS).sort())
    expect(new Set(Object.keys(CHANNELS)).size).toBe(Object.keys(IPC_CHANNELS).length)
  })

  it('exposes exactly the Platform methods plus the two push subscriptions', () => {
    const api = bridge() as unknown as Record<string, unknown>
    expect(Object.keys(api).sort()).toEqual(EXPECTED_SURFACE)
  })

  it('leaks no Electron or Node primitives on the bridge', () => {
    const api = bridge() as unknown as Record<string, unknown>
    for (const forbidden of ['ipcRenderer', 'contextBridge', 'require', 'process', 'Buffer']) {
      expect(Object.keys(api)).not.toContain(forbidden)
    }
  })
})

describe('invoke mapping per channel', () => {
  it('bootstrap calls platform:bootstrap with {} and returns the payload', async () => {
    const seen = await invokeReturns(IPC_CHANNELS.bootstrap, okData({ token: 't', port: 24058, pid: 9 }))
    expect(await bridge().bootstrap()).toEqual({ token: 't', port: 24058, pid: 9 })
    expect(seen).toEqual([`${IPC_CHANNELS.bootstrap}:{}`])
  })

  it('pickFiles calls platform:pickFiles and assembles File objects (E8)', async () => {
    await invokeReturns(IPC_CHANNELS.pickFiles, okData({
      files: [{ name: 'a.png', mediaType: 'image/png', sizeBytes: 4, contentBase64: btoa('abcd') }],
    }))
    const files = await bridge().pickFiles({ multiple: false, accept: ['image/png'] })
    expect(files).toHaveLength(1)
    const file = files[0]
    expect(file).toBeInstanceOf(File)
    expect(file?.name).toBe('a.png')
    expect(file?.type).toBe('image/png')
    expect(file?.size).toBe(4)
    expect(await file?.text()).toBe('abcd')
  })

  it('pickDirectory returns path or null', async () => {
    const seen = await invokeReturns(IPC_CHANNELS.pickDirectory, okData({ path: '/tmp/dir' }))
    expect(await bridge().pickDirectory()).toBe('/tmp/dir')
    expect(seen).toEqual([`${IPC_CHANNELS.pickDirectory}:{}`])
    await invokeReturns(IPC_CHANNELS.pickDirectory, okData({ path: null }))
    expect(await bridge().pickDirectory()).toBeNull()
  })

  it('pickFilePath sends the options and returns the path or null (E22, card R9.9)', async () => {
    const seen = await invokeReturns(IPC_CHANNELS.pickFilePath, okData({ path: '/tmp/report.xlsx' }))
    expect(await bridge().pickFilePath()).toBe('/tmp/report.xlsx')
    expect(seen).toEqual([`${IPC_CHANNELS.pickFilePath}:{}`])
    const seenAccept = await invokeReturns(IPC_CHANNELS.pickFilePath, okData({ path: '/tmp/other.csv' }))
    expect(await bridge().pickFilePath({ accept: ['.xlsx'] })).toBe('/tmp/other.csv')
    expect(seenAccept).toEqual([
      `${IPC_CHANNELS.pickFilePath}:${JSON.stringify({ accept: ['.xlsx'] })}`,
    ])
    await invokeReturns(IPC_CHANNELS.pickFilePath, okData({ path: null }))
    expect(await bridge().pickFilePath()).toBeNull()
  })

  it('captureFrame sends {} by default and returns the raw JPEG bytes (specs/qrsync R11)', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xdb])
    const seen = await invokeReturns(
      IPC_CHANNELS.captureFrame,
      okData({ jpeg, width: 1280, height: 720, occluded: true }),
    )
    expect(await bridge().captureFrame()).toEqual({ jpeg, width: 1280, height: 720, occluded: true })
    expect(seen).toEqual([`${IPC_CHANNELS.captureFrame}:{}`])
  })

  it('captureFrame relays the normalized region to platform:captureFrame (specs/qrsync R11)', async () => {
    const jpeg = new Uint8Array([0xd8])
    const region = { x: 0.1, y: 0.2, w: 0.25, h: 0.5 }
    const seen = await invokeReturns(
      IPC_CHANNELS.captureFrame,
      okData({ jpeg, width: 756, height: 945, occluded: false }),
    )
    expect(await bridge().captureFrame({ region })).toEqual({ jpeg, width: 756, height: 945, occluded: false })
    expect(seen).toEqual([`${IPC_CHANNELS.captureFrame}:${JSON.stringify({ region })}`])
  })

  it('selectRegion answers the normalized region or null (specs/qrsync R11, E16f)', async () => {
    const region = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }
    const seen = await invokeReturns(IPC_CHANNELS.selectRegion, okData({ region }))
    expect(await bridge().selectRegion()).toEqual(region)
    expect(seen).toEqual([`${IPC_CHANNELS.selectRegion}:{}`])
    await invokeReturns(IPC_CHANNELS.selectRegion, okData({ region: null }))
    expect(await bridge().selectRegion()).toBeNull()
  })

  it('hideForCapture relays the hidden flag onto platform:hideForCapture (E16g)', async () => {
    const seen = await invokeReturns(IPC_CHANNELS.hideForCapture, okData({}))
    await bridge().hideForCapture(true)
    await bridge().hideForCapture(false)
    expect(seen).toEqual([
      `${IPC_CHANNELS.hideForCapture}:${JSON.stringify({ hidden: true })}`,
      `${IPC_CHANNELS.hideForCapture}:${JSON.stringify({ hidden: false })}`,
    ])
  })

  it('openExternal sends the url on platform:openExternal', async () => {
    const seen = await invokeReturns(IPC_CHANNELS.openExternal, okData({ ok: true }))
    await bridge().openExternal('https://infinia.app')
    expect(seen).toEqual([`${IPC_CHANNELS.openExternal}:${JSON.stringify({ url: 'https://infinia.app' })}`])
  })

  it('revealInFolder returns the revealed flag', async () => {
    await invokeReturns(IPC_CHANNELS.revealInFolder, okData({ revealed: true }))
    expect(await bridge().revealInFolder('/var/log/infinia')).toBe(true)
    await invokeReturns(IPC_CHANNELS.revealInFolder, okData({ revealed: false }))
    expect(await bridge().revealInFolder('/var/log/infinia')).toBe(false)
  })

  it('copyImageToClipboard encodes the Blob as pngBase64 (E9)', async () => {
    const seen = await invokeReturns(IPC_CHANNELS.copyImage, okData({}))
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
    await bridge().copyImageToClipboard(new Blob([png], { type: 'image/png' }))
    expect(seen).toEqual([
      `${IPC_CHANNELS.copyImage}:${JSON.stringify({ pngBase64: btoa('\u0089PNG') })}`,
    ])
  })

  it('copyText sends the text', async () => {
    const seen = await invokeReturns(IPC_CHANNELS.copyText, okData({}))
    await bridge().copyText('hello world')
    expect(seen).toEqual([`${IPC_CHANNELS.copyText}:${JSON.stringify({ text: 'hello world' })}`])
  })

  it('notify sends title and optional body', async () => {
    const seen = await invokeReturns(IPC_CHANNELS.notify, okData({}))
    await bridge().notify('Done', 'all set')
    await bridge().notify('Done')
    expect(seen).toEqual([
      `${IPC_CHANNELS.notify}:${JSON.stringify({ title: 'Done', body: 'all set' })}`,
      `${IPC_CHANNELS.notify}:${JSON.stringify({ title: 'Done' })}`,
    ])
  })

  it('windowControls maps the three actions onto platform:windowControl', async () => {
    const seen = await invokeReturns(IPC_CHANNELS.windowControl, okData({}))
    const controls = bridge().windowControls()
    await controls.minimize()
    await controls.maximize()
    await controls.close()
    expect(seen).toEqual([
      `${IPC_CHANNELS.windowControl}:${JSON.stringify({ action: 'minimize' })}`,
      `${IPC_CHANNELS.windowControl}:${JSON.stringify({ action: 'maximize' })}`,
      `${IPC_CHANNELS.windowControl}:${JSON.stringify({ action: 'close' })}`,
    ])
  })

  it('restartBackend calls platform:restartBackend with {}', async () => {
    const seen = await invokeReturns(IPC_CHANNELS.restartBackend, okData({}))
    await bridge().restartBackend()
    expect(seen).toEqual([`${IPC_CHANNELS.restartBackend}:{}`])
  })

  it('updateCheck calls platform:updateCheck with {}', async () => {
    await invokeReturns(IPC_CHANNELS.updateCheck, okData({ currentVersion: '1.0.0', status: 'idle' }))
    expect(await bridge().updateCheck()).toEqual({ currentVersion: '1.0.0', status: 'idle' })
  })

  it('setUnreadCount sends the count', async () => {
    const seen = await invokeReturns(IPC_CHANNELS.setUnreadCount, okData({}))
    await bridge().setUnreadCount(3)
    await bridge().setUnreadCount(0)
    expect(seen).toEqual([
      `${IPC_CHANNELS.setUnreadCount}:${JSON.stringify({ count: 3 })}`,
      `${IPC_CHANNELS.setUnreadCount}:${JSON.stringify({ count: 0 })}`,
    ])
  })

  it('adjustZoom relays delta and optional reset onto platform:adjustZoom', async () => {
    const seen = await invokeReturns(IPC_CHANNELS.adjustZoom, okData(1.3))
    expect(await bridge().adjustZoom(0.1)).toBe(1.3)
    expect(seen).toEqual([`${IPC_CHANNELS.adjustZoom}:${JSON.stringify({ delta: 0.1 })}`])
    const resetSeen = await invokeReturns(IPC_CHANNELS.adjustZoom, okData(1))
    await bridge().adjustZoom(0, true)
    expect(resetSeen).toEqual([`${IPC_CHANNELS.adjustZoom}:${JSON.stringify({ delta: 0, reset: true })}`])
  })

  it('capabilities answers synchronously with desktop:true', () => {
    const capabilities = bridge().capabilities()
    expect(capabilities.desktop).toBe(true)
    expect(capabilities.systemNotifications).toBe(true)
    expect(typeof capabilities.updates).toBe('boolean')
  })
})

describe('structured errors (R10/R12)', () => {
  it('rejects with a `CODE: message` error carrying the envelope payload', async () => {
    await invokeReturns(IPC_CHANNELS.openExternal, {
      ok: false,
      error: { code: 'INVALID_URL', message: 'only http and https may be opened externally' },
    })
    await expect(bridge().openExternal('file:///etc/hosts')).rejects.toMatchObject({
      message: 'INVALID_URL: only http and https may be opened externally',
    })
  })

  it('defaults to INTERNAL_ERROR when the code is missing', async () => {
    await invokeReturns(IPC_CHANNELS.copyText, { ok: false, error: { message: 'boom' } })
    await expect(bridge().copyText('x')).rejects.toMatchObject({
      message: 'INTERNAL_ERROR: boom',
    })
  })

  it('rejects with a generic error on a malformed envelope', async () => {
    await invokeReturns(IPC_CHANNELS.copyText, 'garbage')
    await expect(bridge().copyText('x')).rejects.toThrow(/malformed response/)
  })
})

describe('push subscriptions (R14)', () => {
  type Listener = (event: unknown, data: unknown) => void

  function listenersOf(channel: string): Set<Listener> {
    const set = electron.listeners.get(channel)
    if (set === undefined) throw new Error(`no listener attached for ${channel}`)
    return set
  }

  it('attaches exactly one ipcRenderer listener per push channel', () => {
    const unsubscribeA = bridge().onBackendState(() => {})
    const unsubscribeB = bridge().onBackendState(() => {})
    expect(listenersOf(IPC_CHANNELS.backendState).size).toBe(1)
    unsubscribeA()
    expect(listenersOf(IPC_CHANNELS.backendState).size).toBe(1)
    unsubscribeB()
    expect(electron.listeners.get(IPC_CHANNELS.backendState)?.size ?? 0).toBe(0)
  })

  it('delivers only well-formed backendState payloads to handlers', () => {
    const received: unknown[] = []
    const unsubscribe = bridge().onBackendState((data) => received.push(data))
    const dispatch = [...listenersOf(IPC_CHANNELS.backendState)][0]
    if (dispatch === undefined) throw new Error('listener missing')
    dispatch({}, { state: 'ready' })
    dispatch({}, { state: 'failed', message: 'backend exited (exit code 1)' })
    dispatch({}, { state: 'bogus' })
    dispatch({}, 'not an object')
    dispatch({}, { state: 'starting', message: 42 })
    expect(received).toEqual([
      { state: 'ready' },
      { state: 'failed', message: 'backend exited (exit code 1)' },
    ])
    unsubscribe()
  })

  it('delivers only well-formed updateState payloads to handlers', () => {
    const received: unknown[] = []
    const unsubscribe = bridge().onUpdateState((data) => received.push(data))
    const dispatch = [...listenersOf(IPC_CHANNELS.updateState)][0]
    if (dispatch === undefined) throw new Error('listener missing')
    dispatch({}, { currentVersion: '1.0.0', status: 'idle' })
    dispatch({}, { currentVersion: '1.0.0', status: 'downloading', progress: 55 })
    dispatch({}, { currentVersion: '1.0.0', status: 'downloading', progress: 101 })
    dispatch({}, { status: 'idle' })
    expect(received).toEqual([
      { currentVersion: '1.0.0', status: 'idle' },
      { currentVersion: '1.0.0', status: 'downloading', progress: 55 },
    ])
    unsubscribe()
  })

  it('detaches the shared listener once the last handler unsubscribes', () => {
    const first = bridge().onUpdateState(() => {})
    const second = bridge().onUpdateState(() => {})
    expect(electron.listeners.get(IPC_CHANNELS.updateState)?.size).toBe(1)
    first()
    second()
    expect(electron.listeners.has(IPC_CHANNELS.updateState)).toBe(true)
    expect(electron.listeners.get(IPC_CHANNELS.updateState)?.size ?? 0).toBe(0)
  })
})
