import { describe, expect, it, vi } from 'vitest'

import { runPlatformContract } from '@infinia/v2-client'

import type { InfiniaDesktopBridge } from '../ipc-contracts.js'
import { createDesktopPlatform, getInfiniaDesktopBridge } from './desktop-platform.js'

// desktopPlatform mapping test: a fake `window.infiniaDesktop` records every
// bridge call and the factory must map each `Platform` method onto exactly the
// right bridge method with the right arguments.

interface FakeBridge extends InfiniaDesktopBridge {
  calls: string[]
}

function fakeBridge(): FakeBridge {
  const calls: string[] = []
  return {
    calls,
    bootstrap: async () => {
      calls.push('bootstrap')
      return { token: 'tok', port: 24058, pid: 4 }
    },
    pickFiles: async (opts) => {
      calls.push(`pickFiles:${opts.multiple}`)
      return [new File(['hello'], 'a.txt', { type: 'text/plain' })]
    },
    pickDirectory: async () => {
      calls.push('pickDirectory')
      return '/tmp/dir'
    },
    pickFilePath: async (opts) => {
      calls.push(`pickFilePath:${JSON.stringify(opts?.accept ?? null)}`)
      return '/tmp/report.xlsx'
    },
    captureFrame: async (opts) => {
      calls.push(`captureFrame:${JSON.stringify(opts ?? null)}`)
      return { jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xdb]), width: 756, height: 473, occluded: false }
    },
    selectRegion: async () => {
      calls.push('selectRegion')
      return null
    },
    hideForCapture: async (hidden) => {
      calls.push(`hideForCapture:${hidden}`)
    },
    openExternal: async (url) => {
      calls.push(`openExternal:${url}`)
    },
    revealInFolder: async (path) => {
      calls.push(`revealInFolder:${path}`)
      return true
    },
    copyImageToClipboard: async (blob) => {
      calls.push(`copyImage:${blob.size}`)
    },
    copyText: async (text) => {
      calls.push(`copyText:${text}`)
    },
    notify: async (title, body) => {
      calls.push(`notify:${title}:${body ?? ''}`)
    },
    windowControls: () => ({
      minimize: async () => {
        calls.push('minimize')
      },
      maximize: async () => {
        calls.push('maximize')
      },
      close: async () => {
        calls.push('close')
      },
    }),
    restartBackend: async () => {
      calls.push('restartBackend')
    },
    updateCheck: async () => {
      calls.push('updateCheck')
      return { currentVersion: '1.0.0', latestVersion: '1.1.0', status: 'ready' }
    },
    capabilities: () => {
      calls.push('capabilities')
      return { desktop: true, systemNotifications: true, updates: true }
    },
    setUnreadCount: async (count) => {
      calls.push(`setUnreadCount:${count}`)
    },
    adjustZoom: async (delta, reset) => {
      calls.push(`adjustZoom:${delta}:${reset === true}`)
      return 1
    },
    setDesktopSettings: async () => {
      calls.push('setDesktopSettings')
    },
    setPowerSaveBlocked: async () => {
      calls.push('setPowerSaveBlocked')
    },
    proxyTest: async () => {
      calls.push('proxyTest')
      return { ok: true, status: 200 }
    },
    openDevTools: async () => {
      calls.push('openDevTools')
    },
    onUpdateState: () => {
      calls.push('onUpdateState')
      return () => {}
    },
    onBackendState: () => {
      calls.push('onBackendState')
      return () => {}
    },
  }
}

describe('createDesktopPlatform — mapping onto the bridge', () => {
  it('pickFiles delegates and returns the bridge Files', async () => {
    const bridge = fakeBridge()
    const files = await createDesktopPlatform(bridge).pickFiles({ multiple: true, accept: ['image/png'] })
    expect(bridge.calls).toEqual(['pickFiles:true'])
    expect(files).toHaveLength(1)
    expect(files[0]?.name).toBe('a.txt')
  })

  it('pickDirectory delegates', async () => {
    const bridge = fakeBridge()
    expect(await createDesktopPlatform(bridge).pickDirectory()).toBe('/tmp/dir')
    expect(bridge.calls).toEqual(['pickDirectory'])
  })

  it('pickFilePath delegates without options (card R9.9)', async () => {
    const bridge = fakeBridge()
    expect(await createDesktopPlatform(bridge).pickFilePath()).toBe('/tmp/report.xlsx')
    expect(bridge.calls).toEqual(['pickFilePath:null'])
  })

  it('pickFilePath delegates the accept options', async () => {
    const bridge = fakeBridge()
    expect(await createDesktopPlatform(bridge).pickFilePath({ accept: ['.xlsx'] })).toBe(
      '/tmp/report.xlsx',
    )
    expect(bridge.calls).toEqual(['pickFilePath:[".xlsx"]'])
  })

  it('openExternal delegates the url unchanged', async () => {
    const bridge = fakeBridge()
    await createDesktopPlatform(bridge).openExternal('https://infinia.app/docs')
    expect(bridge.calls).toEqual(['openExternal:https://infinia.app/docs'])
  })

  it('revealInFolder delegates and returns the flag', async () => {
    const bridge = fakeBridge()
    expect(await createDesktopPlatform(bridge).revealInFolder('/var/log')).toBe(true)
    expect(bridge.calls).toEqual(['revealInFolder:/var/log'])
  })

  it('copyImageToClipboard delegates the Blob', async () => {
    const bridge = fakeBridge()
    await createDesktopPlatform(bridge).copyImageToClipboard(new Blob([new Uint8Array([1, 2, 3])]))
    expect(bridge.calls).toEqual(['copyImage:3'])
  })

  it('copyText delegates', async () => {
    const bridge = fakeBridge()
    await createDesktopPlatform(bridge).copyText('copy me')
    expect(bridge.calls).toEqual(['copyText:copy me'])
  })

  it('notify delegates title and optional body', async () => {
    const bridge = fakeBridge()
    const platform = createDesktopPlatform(bridge)
    await platform.notify('Title', 'Body')
    await platform.notify('Title')
    expect(bridge.calls).toEqual(['notify:Title:Body', 'notify:Title:'])
  })

  it('windowControls maps minimize/maximize/close onto the bridge controls', async () => {
    const bridge = fakeBridge()
    const controls = createDesktopPlatform(bridge).windowControls()
    expect(bridge.calls).toEqual([])
    await controls.minimize()
    await controls.maximize()
    await controls.close()
    expect(bridge.calls).toEqual(['minimize', 'maximize', 'close'])
  })

  it('restartBackend delegates', async () => {
    const bridge = fakeBridge()
    await createDesktopPlatform(bridge).restartBackend()
    expect(bridge.calls).toEqual(['restartBackend'])
  })

  it('checkForUpdate maps the UpdateStatus projection', async () => {
    const bridge = fakeBridge()
    expect(await createDesktopPlatform(bridge).checkForUpdate()).toEqual({
      available: true,
      version: '1.1.0',
    })
    expect(bridge.calls).toEqual(['updateCheck'])
  })

  it('checkForUpdate reports unavailable without a newer version', async () => {
    const bridge = fakeBridge()
    bridge.updateCheck = async () => ({ currentVersion: '1.1.0', status: 'idle' })
    expect(await createDesktopPlatform(bridge).checkForUpdate()).toEqual({ available: false })
  })

  it('capabilities is synchronous and passes the bridge answer through', () => {
    const bridge = fakeBridge()
    expect(createDesktopPlatform(bridge).capabilities()).toEqual({
      desktop: true,
      systemNotifications: true,
      updates: true,
    })
    expect(bridge.calls).toEqual(['capabilities'])
  })

  it('setUnreadCount is reachable through the bridge for host-specific UI (F7.4)', async () => {
    const bridge = fakeBridge()
    await bridge.setUnreadCount(3)
    expect(bridge.calls).toEqual(['setUnreadCount:3'])
  })
})

describe('getInfiniaDesktopBridge', () => {
  it('throws an English error when the bridge is missing', () => {
    expect(() => getInfiniaDesktopBridge()).toThrowError(/desktop bridge is unavailable/)
  })

  it('returns window.infiniaDesktop when present', () => {
    const bridge = fakeBridge()
    vi.stubGlobal('window', { infiniaDesktop: bridge })
    try {
      expect(getInfiniaDesktopBridge()).toBe(bridge)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('platform contract (packages/client)', () => {
  it('satisfies runPlatformContract', async () => {
    await runPlatformContract(createDesktopPlatform(fakeBridge()))
  })
})
