import { describe, expect, it } from 'vitest'

import { DEFAULT_DESKTOP_SETTINGS } from '@infinia/v2-protocol'

import { IPC_CHANNELS } from '../ipc-channels.js'
import { IpcError, type IpcResult } from '../ipc-contracts.js'
import {
  createChannelRegistry,
  invokeChannel,
  registerIpcHandlers,
  type ChannelDeps,
  type IpcEventLike,
  type IpcMainLike,
} from './ipc.js'

function fakeDeps(): ChannelDeps & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    bootstrap: () => {
      calls.push('bootstrap')
      return { token: 'tok', port: 24058, pid: 7 }
    },
    pickFiles: async () => {
      calls.push('pickFiles')
      return { files: [{ name: 'a.png', mediaType: 'image/png', sizeBytes: 3, contentBase64: 'AAA' }] }
    },
    pickDirectory: async () => {
      calls.push('pickDirectory')
      return { path: '/tmp/dir' }
    },
    pickFilePath: async (input) => {
      calls.push(`pickFilePath:${JSON.stringify(input)}`)
      return { path: '/tmp/report.xlsx' }
    },
    captureFrame: async (input) => {
      calls.push(`captureFrame:${JSON.stringify(input)}`)
      return { jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xdb]), width: 1280, height: 720, occluded: false }
    },
    selectRegion: async () => {
      calls.push('selectRegion')
      return { region: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } }
    },
    hideForCapture: async (input) => {
      calls.push(`hideForCapture:${input.hidden}`)
      return {}
    },
    openExternal: async (input) => {
      calls.push(`openExternal:${input.url}`)
      return { ok: true }
    },
    revealInFolder: async (input) => {
      calls.push(`revealInFolder:${input.path}`)
      return { revealed: true }
    },
    copyText: async (input) => {
      calls.push(`copyText:${input.text}`)
      return {}
    },
    copyImage: async () => {
      calls.push('copyImage')
      return {}
    },
    notify: async (input) => {
      calls.push(`notify:${input.title}`)
      return {}
    },
    windowControl: async (input) => {
      calls.push(`windowControl:${input.action}`)
      return {}
    },
    restartBackend: async () => {
      calls.push('restartBackend')
      return {}
    },
    updateCheck: async () => {
      calls.push('updateCheck')
      return { currentVersion: '1.0.0', status: 'idle' }
    },
    capabilities: () => {
      calls.push('capabilities')
      return { desktop: true, systemNotifications: true, updates: false }
    },
    setUnreadCount: async (input) => {
      calls.push(`setUnreadCount:${input.count}`)
      return {}
    },
    adjustZoom: async (input) => {
      calls.push(`adjustZoom:${input.delta}:${input.reset === true}`)
      return 1.2
    },
    setDesktopSettings: async (input) => {
      calls.push(`setDesktopSettings:${input.trayEnabled}:${input.showAppKey}`)
      return {}
    },
    setPowerSaveBlocked: async (input) => {
      calls.push(`setPowerSaveBlocked:${input.busy}`)
      return {}
    },
    proxyTest: async () => {
      calls.push('proxyTest')
      return { ok: true, status: 200 }
    },
    openDevTools: async () => {
      calls.push('openDevTools')
      return {}
    },
  }
}

const ALL_INVOKE_CHANNELS = [
  IPC_CHANNELS.bootstrap,
  IPC_CHANNELS.pickFiles,
  IPC_CHANNELS.pickDirectory,
  IPC_CHANNELS.pickFilePath,
  IPC_CHANNELS.captureFrame,
  IPC_CHANNELS.selectRegion,
  IPC_CHANNELS.hideForCapture,
  IPC_CHANNELS.openExternal,
  IPC_CHANNELS.revealInFolder,
  IPC_CHANNELS.copyText,
  IPC_CHANNELS.copyImage,
  IPC_CHANNELS.notify,
  IPC_CHANNELS.windowControl,
  IPC_CHANNELS.restartBackend,
  IPC_CHANNELS.updateCheck,
  IPC_CHANNELS.capabilities,
  IPC_CHANNELS.setUnreadCount,
  IPC_CHANNELS.adjustZoom,
  IPC_CHANNELS.setDesktopSettings,
  IPC_CHANNELS.setPowerSaveBlocked,
  IPC_CHANNELS.proxyTest,
  IPC_CHANNELS.openDevTools,
] as const

describe('invokeChannel — valid payloads (per-channel positive case)', () => {
  const cases: ReadonlyArray<readonly [string, unknown]> = [
    [IPC_CHANNELS.bootstrap, {}],
    [IPC_CHANNELS.pickFiles, { multiple: false, accept: ['image/png'] }],
    [IPC_CHANNELS.pickFiles, { multiple: true }],
    [IPC_CHANNELS.pickDirectory, {}],
    [IPC_CHANNELS.captureFrame, {}],
    [IPC_CHANNELS.captureFrame, { region: { x: 0.1, y: 0.2, w: 0.25, h: 0.25 } }],
    [IPC_CHANNELS.captureFrame, { region: { x: 0, y: 0, w: 1, h: 1 } }],
    [IPC_CHANNELS.selectRegion, {}],
    [IPC_CHANNELS.hideForCapture, { hidden: true }],
    [IPC_CHANNELS.hideForCapture, { hidden: false }],
    [IPC_CHANNELS.openExternal, { url: 'https://infinia.app/docs' }],
    [IPC_CHANNELS.openExternal, { url: 'http://example.com' }],
    [IPC_CHANNELS.revealInFolder, { path: '/var/log/infinia' }],
    [IPC_CHANNELS.copyText, { text: 'hello' }],
    [IPC_CHANNELS.copyImage, { pngBase64: 'AAAA' }],
    [IPC_CHANNELS.notify, { title: 'Saved' }],
    [IPC_CHANNELS.notify, { title: 'Saved', body: 'session exported' }],
    [IPC_CHANNELS.windowControl, { action: 'minimize' }],
    [IPC_CHANNELS.windowControl, { action: 'maximize' }],
    [IPC_CHANNELS.windowControl, { action: 'close' }],
    [IPC_CHANNELS.restartBackend, {}],
    [IPC_CHANNELS.updateCheck, {}],
    [IPC_CHANNELS.capabilities, {}],
    [IPC_CHANNELS.setUnreadCount, { count: 3 }],
    [IPC_CHANNELS.setUnreadCount, { count: 0 }],
    [IPC_CHANNELS.adjustZoom, { delta: 0.1 }],
    [IPC_CHANNELS.adjustZoom, { delta: -0.1, reset: false }],
    [IPC_CHANNELS.adjustZoom, { delta: 0, reset: true }],
    [IPC_CHANNELS.setDesktopSettings, DEFAULT_DESKTOP_SETTINGS],
    [IPC_CHANNELS.setDesktopSettings, { ...DEFAULT_DESKTOP_SETTINGS, trayEnabled: false }],
    [IPC_CHANNELS.setPowerSaveBlocked, { busy: true }],
    [IPC_CHANNELS.setPowerSaveBlocked, { busy: false }],
    [IPC_CHANNELS.proxyTest, {}],
    [IPC_CHANNELS.openDevTools, {}],
  ]

  it.each(cases)('accepts %s with %j', async (channel, payload) => {
    const deps = fakeDeps()
    const result = await invokeChannel(createChannelRegistry(deps), channel, payload)
    expect(result.ok).toBe(true)
    expect(deps.calls.length).toBe(1)
  })

  it('returns the handler response as data', async () => {
    const deps = fakeDeps()
    const result = await invokeChannel(createChannelRegistry(deps), IPC_CHANNELS.bootstrap, {})
    expect(result).toEqual({ ok: true, data: { token: 'tok', port: 24058, pid: 7 } })
  })
})

describe('invokeChannel — invalid payloads are rejected with INVALID_PARAMS (E4)', () => {
  const cases: ReadonlyArray<readonly [string, unknown]> = [
    [IPC_CHANNELS.bootstrap, { extra: 1 }],
    [IPC_CHANNELS.bootstrap, 'nope'],
    [IPC_CHANNELS.pickFiles, { multiple: 'yes' }],
    [IPC_CHANNELS.pickFiles, {}],
    [IPC_CHANNELS.pickFiles, { multiple: false, accept: 'image/png' }],
    [IPC_CHANNELS.pickDirectory, { unexpected: true }],
    // captureFrame region validation (specs/qrsync R11): normalized 0..1,
    // finite, w/h in (0, 1], strictObject — rejected at the boundary.
    [IPC_CHANNELS.captureFrame, { region: 'full' }],
    [IPC_CHANNELS.captureFrame, { region: { x: 0, y: 0, w: 0, h: 0.5 } }],
    [IPC_CHANNELS.captureFrame, { region: { x: 0, y: 0, w: -0.25, h: 0.5 } }],
    [IPC_CHANNELS.captureFrame, { region: { x: 0, y: 0, w: 1.5, h: 0.5 } }],
    [IPC_CHANNELS.captureFrame, { region: { x: 0, y: 0, w: Number.NaN, h: 0.5 } }],
    [IPC_CHANNELS.captureFrame, { region: { x: 0, y: 0, w: Number.POSITIVE_INFINITY, h: 0.5 } }],
    [IPC_CHANNELS.captureFrame, { region: { x: 0, y: 0, w: 0.25 } }],
    [IPC_CHANNELS.captureFrame, { region: { x: 0, y: 0, w: 0.25, h: 0.5, extra: 1 } }],
    [IPC_CHANNELS.captureFrame, { region: { x: -0.1, y: 0, w: 0.25, h: 0.5 } }],
    [IPC_CHANNELS.captureFrame, { region: { x: 0, y: 0, w: 0.25, h: 0.5 }, extra: 1 }],
    // selectRegion / hideForCapture are strict `{}` / `{hidden: boolean}` (specs/qrsync R11).
    [IPC_CHANNELS.selectRegion, { force: true }],
    [IPC_CHANNELS.selectRegion, 'pick'],
    [IPC_CHANNELS.hideForCapture, {}],
    [IPC_CHANNELS.hideForCapture, { hidden: 'yes' }],
    [IPC_CHANNELS.hideForCapture, { hidden: true, extra: 1 }],
    [IPC_CHANNELS.openExternal, { url: 42 }],
    [IPC_CHANNELS.openExternal, {}],
    [IPC_CHANNELS.revealInFolder, {}],
    [IPC_CHANNELS.revealInFolder, { path: '' }],
    [IPC_CHANNELS.copyText, {}],
    [IPC_CHANNELS.copyText, { text: 1 }],
    [IPC_CHANNELS.copyImage, { pngBase64: '' }],
    [IPC_CHANNELS.copyImage, {}],
    [IPC_CHANNELS.notify, {}],
    [IPC_CHANNELS.notify, { title: 't', body: 5 }],
    [IPC_CHANNELS.windowControl, { action: 'destroy' }],
    [IPC_CHANNELS.windowControl, {}],
    [IPC_CHANNELS.restartBackend, { force: true }],
    [IPC_CHANNELS.updateCheck, { x: 1 }],
    [IPC_CHANNELS.capabilities, { desktop: false }],
    [IPC_CHANNELS.setUnreadCount, { count: -1 }],
    [IPC_CHANNELS.setUnreadCount, { count: 1.5 }],
    [IPC_CHANNELS.setUnreadCount, { count: '3' }],
    [IPC_CHANNELS.adjustZoom, {}],
    [IPC_CHANNELS.adjustZoom, { delta: 'big' }],
    [IPC_CHANNELS.adjustZoom, { delta: 0.1, reset: 'yes' }],
    [IPC_CHANNELS.adjustZoom, { delta: 0.1, extra: 1 }],
    [IPC_CHANNELS.setDesktopSettings, {}],
    [IPC_CHANNELS.setDesktopSettings, { ...DEFAULT_DESKTOP_SETTINGS, proxyMode: 'direct' }],
    [IPC_CHANNELS.setDesktopSettings, { ...DEFAULT_DESKTOP_SETTINGS, proxyServer: 8080 }],
    [IPC_CHANNELS.setDesktopSettings, { ...DEFAULT_DESKTOP_SETTINGS, extra: 1 }],
    [IPC_CHANNELS.setPowerSaveBlocked, { busy: 'yes' }],
    [IPC_CHANNELS.setPowerSaveBlocked, {}],
    [IPC_CHANNELS.proxyTest, { url: 'https://elsewhere' }],
    [IPC_CHANNELS.openDevTools, { mode: 'detach' }],
  ]

  it.each(cases)('rejects %s with %j without calling the handler', async (channel, payload) => {
    const deps = fakeDeps()
    const result = await invokeChannel(createChannelRegistry(deps), channel, payload)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('INVALID_PARAMS')
    expect(deps.calls).toEqual([])
  })
})

describe('invokeChannel — platform:pickFilePath (E22, card R9.9)', () => {
  it('passes {} to the handler exactly once and returns its answer as data', async () => {
    const deps = fakeDeps()
    const result = await invokeChannel(createChannelRegistry(deps), IPC_CHANNELS.pickFilePath, {})
    expect(result).toEqual({ ok: true, data: { path: '/tmp/report.xlsx' } })
    expect(deps.calls).toEqual(['pickFilePath:{}'])
  })

  it('hands the accept list to the handler', async () => {
    const deps = fakeDeps()
    const result = await invokeChannel(createChannelRegistry(deps), IPC_CHANNELS.pickFilePath, {
      accept: ['.xlsx'],
    })
    expect(result.ok).toBe(true)
    expect(deps.calls).toEqual(['pickFilePath:{"accept":[".xlsx"]}'])
  })

  it.each([[{ multiple: true }], [{ path: 'x' }], [{ accept: 'xlsx' }]])(
    'rejects %j with INVALID_PARAMS without calling the handler',
    async (payload) => {
      const deps = fakeDeps()
      const result = await invokeChannel(createChannelRegistry(deps), IPC_CHANNELS.pickFilePath, payload)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.error.code).toBe('INVALID_PARAMS')
      expect(deps.calls).toEqual([])
    },
  )
})

describe('invokeChannel — platform:captureFrame (specs/qrsync R11, 2026-12-22 revision)', () => {
  it('passes {} to the handler and returns the raw JPEG bytes as data', async () => {
    const deps = fakeDeps()
    const result = await invokeChannel(createChannelRegistry(deps), IPC_CHANNELS.captureFrame, {})
    expect(result).toEqual({
      ok: true,
      data: { jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xdb]), width: 1280, height: 720, occluded: false },
    })
    expect(deps.calls).toEqual(['captureFrame:{}'])
  })

  it('hands a valid normalized region to the handler unchanged', async () => {
    const deps = fakeDeps()
    const region = { x: 0.1, y: 0.2, w: 0.25, h: 0.5 }
    const result = await invokeChannel(createChannelRegistry(deps), IPC_CHANNELS.captureFrame, { region })
    expect(result.ok).toBe(true)
    expect(deps.calls).toEqual([`captureFrame:${JSON.stringify({ region })}`])
  })

  it('a handler CAPTURE_FAILED crosses as the structured error (no Screen Recording permission)', async () => {
    const deps = fakeDeps()
    deps.captureFrame = async () => {
      throw new IpcError('CAPTURE_FAILED', 'screen capture returned an empty image')
    }
    const result = await invokeChannel(createChannelRegistry(deps), IPC_CHANNELS.captureFrame, {})
    expect(result).toEqual({
      ok: false,
      error: { code: 'CAPTURE_FAILED', message: 'screen capture returned an empty image' },
    })
  })
})

describe('invokeChannel — platform:selectRegion / platform:hideForCapture (specs/qrsync R11)', () => {
  it('selectRegion answers the normalized region', async () => {
    const deps = fakeDeps()
    const result = await invokeChannel(createChannelRegistry(deps), IPC_CHANNELS.selectRegion, {})
    expect(result).toEqual({ ok: true, data: { region: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } } })
    expect(deps.calls).toEqual(['selectRegion'])
  })

  it('selectRegion answers a null region on cancel', async () => {
    const deps = fakeDeps()
    deps.selectRegion = async () => ({ region: null })
    const result = await invokeChannel(createChannelRegistry(deps), IPC_CHANNELS.selectRegion, {})
    expect(result).toEqual({ ok: true, data: { region: null } })
  })

  it('selectRegion rejects with CAPTURE_FAILED when the main window is gone', async () => {
    const deps = fakeDeps()
    deps.selectRegion = async () => {
      throw new IpcError('CAPTURE_FAILED', 'region selection failed: the main window is gone')
    }
    const result = await invokeChannel(createChannelRegistry(deps), IPC_CHANNELS.selectRegion, {})
    expect(result).toEqual({
      ok: false,
      error: { code: 'CAPTURE_FAILED', message: 'region selection failed: the main window is gone' },
    })
  })

  it('hideForCapture relays the hidden flag and answers {}', async () => {
    const deps = fakeDeps()
    const shown = await invokeChannel(createChannelRegistry(deps), IPC_CHANNELS.hideForCapture, { hidden: false })
    expect(shown).toEqual({ ok: true, data: {} })
    await invokeChannel(createChannelRegistry(deps), IPC_CHANNELS.hideForCapture, { hidden: true })
    expect(deps.calls).toEqual(['hideForCapture:false', 'hideForCapture:true'])
  })
})

describe('invokeChannel — openExternal protocol whitelist (R10, E6)', () => {
  const wrongProtocolUrls = [
    'file:///etc/hosts',
    'javascript:alert(1)',
    'ftp://example.com/pub',
    'data:text/html,hello',
    'app://shell/settings',
  ]
  const unparseableUrls = ['not a url at all', '']

  it.each(wrongProtocolUrls)('rejects %j with INVALID_URL and never calls shell', async (url) => {
    const deps = fakeDeps()
    const result = await invokeChannel(createChannelRegistry(deps), IPC_CHANNELS.openExternal, { url })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe('INVALID_URL')
      expect(result.error.message).toMatch(/only http and https/i)
    }
    expect(deps.calls).toEqual([])
  })

  it.each(unparseableUrls)('rejects the unparseable %j with INVALID_URL', async (url) => {
    const deps = fakeDeps()
    const result = await invokeChannel(createChannelRegistry(deps), IPC_CHANNELS.openExternal, { url })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe('INVALID_URL')
      expect(result.error.message).toMatch(/unsupported url/i)
    }
    expect(deps.calls).toEqual([])
  })
})

describe('invokeChannel — errors and unknown channels', () => {
  it('answers UNKNOWN_CHANNEL for names outside the table (R12)', async () => {
    const deps = fakeDeps()
    const result = await invokeChannel(createChannelRegistry(deps), 'platform:unknown', {})
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('UNKNOWN_CHANNEL')
    expect(deps.calls).toEqual([])
  })

  it('passes handler IpcError codes through', async () => {
    const deps = fakeDeps()
    deps.copyImage = async () => {
      throw new IpcError('INVALID_PARAMS', 'pngBase64 did not decode to a valid image')
    }
    const result = await invokeChannel(createChannelRegistry(deps), IPC_CHANNELS.copyImage, {
      pngBase64: 'ZZZZ',
    })
    expect(result).toEqual({
      ok: false,
      error: { code: 'INVALID_PARAMS', message: 'pngBase64 did not decode to a valid image' },
    })
  })

  it('maps unexpected handler failures to INTERNAL_ERROR', async () => {
    const deps = fakeDeps()
    deps.copyText = async () => {
      throw new Error('clipboard backend exploded')
    }
    const result = await invokeChannel(createChannelRegistry(deps), IPC_CHANNELS.copyText, {
      text: 'hi',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.message).toBe('clipboard backend exploded')
    if (!result.ok) expect(result.error.code).toBe('INTERNAL_ERROR')
  })
})

describe('registerIpcHandlers — sender origin check (R12, E5)', () => {
  function fakeIpcMain(): IpcMainLike & { handlers: Map<string, (event: IpcEventLike, payload: unknown) => Promise<IpcResult<unknown>>> } {
    const handlers = new Map<string, (event: IpcEventLike, payload: unknown) => Promise<IpcResult<unknown>>>()
    return {
      handlers,
      handle: (channel, handler) => {
        handlers.set(channel, handler)
      },
    }
  }

  it('registers exactly the invoke channels and no push channel', () => {
    const ipc = fakeIpcMain()
    registerIpcHandlers(ipc, createChannelRegistry(fakeDeps()), () => 'http://127.0.0.1:24058')
    expect([...ipc.handlers.keys()].sort()).toEqual([...ALL_INVOKE_CHANNELS].sort())
    expect(ipc.handlers.has(IPC_CHANNELS.updateState)).toBe(false)
    expect(ipc.handlers.has(IPC_CHANNELS.backendState)).toBe(false)
  })

  it('accepts an invoke from the allowed origin', async () => {
    const deps = fakeDeps()
    const ipc = fakeIpcMain()
    registerIpcHandlers(ipc, createChannelRegistry(deps), () => 'http://127.0.0.1:24058')
    const handler = ipc.handlers.get(IPC_CHANNELS.pickDirectory)
    if (handler === undefined) throw new Error('pickDirectory handler not registered')
    const result = await handler({ senderFrame: { origin: 'http://127.0.0.1:24058' } }, {})
    expect(result.ok).toBe(true)
    expect(deps.calls).toEqual(['pickDirectory'])
  })

  it('rejects an invoke from any other origin untouched', async () => {
    const deps = fakeDeps()
    const ipc = fakeIpcMain()
    const lines: string[] = []
    registerIpcHandlers(ipc, createChannelRegistry(deps), () => 'http://127.0.0.1:24058', (line) => {
      lines.push(line)
    })
    const handler = ipc.handlers.get(IPC_CHANNELS.pickFiles)
    if (handler === undefined) throw new Error('pickFiles handler not registered')
    const result = await handler({ senderFrame: { origin: 'https://evil.example' } }, { multiple: false })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('FORBIDDEN_ORIGIN')
    expect(deps.calls).toEqual([])
    expect(lines).toHaveLength(1)
  })

  it('rejects a null senderFrame', async () => {
    const deps = fakeDeps()
    const ipc = fakeIpcMain()
    registerIpcHandlers(ipc, createChannelRegistry(deps), () => 'http://127.0.0.1:24058')
    const handler = ipc.handlers.get(IPC_CHANNELS.copyText)
    if (handler === undefined) throw new Error('copyText handler not registered')
    const result = await handler({ senderFrame: null }, { text: 'hi' })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('FORBIDDEN_ORIGIN')
    expect(deps.calls).toEqual([])
  })

  it('re-reads the allowed origin per call (port may change after restartBackend)', async () => {
    const deps = fakeDeps()
    const ipc = fakeIpcMain()
    let port = 24058
    registerIpcHandlers(ipc, createChannelRegistry(deps), () => `http://127.0.0.1:${port}`)
    const handler = ipc.handlers.get(IPC_CHANNELS.pickDirectory)
    if (handler === undefined) throw new Error('pickDirectory handler not registered')
    const before = await handler({ senderFrame: { origin: 'http://127.0.0.1:24058' } }, {})
    expect(before.ok).toBe(true)
    port = 31000
    const stale = await handler({ senderFrame: { origin: 'http://127.0.0.1:24058' } }, {})
    expect(stale.ok).toBe(false)
    const fresh = await handler({ senderFrame: { origin: 'http://127.0.0.1:31000' } }, {})
    expect(fresh.ok).toBe(true)
  })
})
