import { afterEach, describe, expect, it, vi } from 'vitest'

import { createBrowserPlatform } from './browser.js'
import { runPlatformContract } from './contract.js'
import { getPlatform, resetPlatform, setPlatform } from './registry.js'
import type { Platform } from './types.js'

// Contract tests for card F0.6. Vitest runs in the plain node environment, so
// the browser globals each case needs are injected with vi.stubGlobal and
// unwound in afterEach (globals + registry) to keep cases independent.

interface FakeInputElement {
  type: string
  multiple: boolean
  accept: string
  files: File[] | null
  removed: boolean
  clickCount: number
  listeners: Map<string, Array<() => void>>
  addEventListener(type: string, listener: () => void): void
  click(): void
  remove(): void
  dispatch(type: string): void
}

function makeFakeDocument(): {
  document: { createElement(tag: string): FakeInputElement; body: { appended: unknown[]; appendChild(child: unknown): void } }
  inputs: FakeInputElement[]
} {
  const inputs: FakeInputElement[] = []
  const document = {
    createElement(tag: string) {
      if (tag !== 'input') throw new Error(`unexpected element requested: ${tag}`)
      const input: FakeInputElement = {
        type: '',
        multiple: false,
        accept: '',
        files: null,
        removed: false,
        clickCount: 0,
        listeners: new Map(),
        addEventListener(type, listener) {
          const list = input.listeners.get(type) ?? []
          list.push(listener)
          input.listeners.set(type, list)
        },
        click() {
          input.clickCount += 1
        },
        remove() {
          input.removed = true
        },
        dispatch(type) {
          for (const listener of input.listeners.get(type) ?? []) listener()
        },
      }
      inputs.push(input)
      return input
    },
    body: {
      appended: [] as unknown[],
      appendChild(child: unknown) {
        document.body.appended.push(child)
      },
    },
  }
  return { document, inputs }
}

function makeFakePlatform(): Platform {
  return {
    pickFiles: async () => [],
    pickDirectory: async () => null,
    pickFilePath: async () => null,
    openExternal: async () => {},
    revealInFolder: async () => false,
    copyImageToClipboard: async () => {},
    copyText: async () => {},
    notify: async () => {},
    windowControls: () => ({
      minimize: async () => {},
      maximize: async () => {},
      close: async () => {},
    }),
    restartBackend: async () => {},
    checkForUpdate: async () => ({ available: false }),
    capabilities: () => ({ desktop: true, systemNotifications: true, updates: false }),
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  resetPlatform()
})

describe('browser platform: openExternal', () => {
  it('rejects non-http/https schemes without opening anything', async () => {
    const open = vi.fn()
    vi.stubGlobal('window', { open })
    const platform = createBrowserPlatform()
    await expect(platform.openExternal('file:///etc/passwd')).rejects.toThrow('unsupported url')
    await expect(platform.openExternal('javascript:void(0)')).rejects.toThrow('unsupported url')
    await expect(platform.openExternal('not a url at all')).rejects.toThrow('unsupported url')
    expect(open).not.toHaveBeenCalled()
  })

  it('opens http/https urls in a new noopener tab', async () => {
    const open = vi.fn()
    vi.stubGlobal('window', { open })
    await createBrowserPlatform().openExternal('https://example.com/infinia')
    expect(open).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith('https://example.com/infinia', '_blank', 'noopener')
  })
})

describe('browser platform: degraded capabilities', () => {
  it('pickDirectory resolves null', async () => {
    await expect(createBrowserPlatform().pickDirectory()).resolves.toBeNull()
  })

  it('pickFilePath resolves null, with and without options (card R9.9)', async () => {
    const platform = createBrowserPlatform()
    await expect(platform.pickFilePath()).resolves.toBeNull()
    await expect(platform.pickFilePath({ accept: ['.xlsx'] })).resolves.toBeNull()
  })

  it('revealInFolder resolves false', async () => {
    await expect(createBrowserPlatform().revealInFolder('/tmp/infinia/screenshot.png')).resolves.toBe(
      false,
    )
  })

  it('capabilities are all false', () => {
    expect(createBrowserPlatform().capabilities()).toEqual({
      desktop: false,
      systemNotifications: false,
      updates: false,
    })
  })
})

describe('browser platform: pickFiles', () => {
  it('creates a file input, clicks it, and resolves the chosen files on change', async () => {
    const { document, inputs } = makeFakeDocument()
    vi.stubGlobal('document', document)
    const fileA = new File(['a'], 'a.png', { type: 'image/png' })
    const fileB = new File(['b'], 'b.png', { type: 'image/png' })

    const pending = createBrowserPlatform().pickFiles({
      multiple: true,
      accept: ['image/png', 'image/jpeg'],
    })

    expect(inputs).toHaveLength(1)
    const input = inputs[0]!
    expect(input.type).toBe('file')
    expect(input.multiple).toBe(true)
    expect(input.accept).toBe('image/png,image/jpeg')
    expect(input.clickCount).toBe(1)
    expect(document.body.appended).toContain(input)
    expect(input.removed).toBe(false)

    input.files = [fileA, fileB]
    input.dispatch('change')
    await expect(pending).resolves.toEqual([fileA, fileB])
    expect(input.removed).toBe(true)
  })

  it('resolves empty when the picker is cancelled', async () => {
    const { document, inputs } = makeFakeDocument()
    vi.stubGlobal('document', document)
    const pending = createBrowserPlatform().pickFiles({ multiple: false })
    const input = inputs[0]!
    input.dispatch('cancel')
    await expect(pending).resolves.toEqual([])
    expect(input.removed).toBe(true)
  })
})

describe('browser platform: clipboard and notifications', () => {
  it('copyImageToClipboard writes an image/png ClipboardItem', async () => {
    const write = vi.fn(async () => {})
    class FakeClipboardItem {
      data: Record<string, Blob>
      constructor(data: Record<string, Blob>) {
        this.data = data
      }
    }
    vi.stubGlobal('navigator', { clipboard: { write } } as unknown as Navigator)
    vi.stubGlobal('ClipboardItem', FakeClipboardItem)

    const blob = new Blob(['png-bytes'], { type: 'image/png' })
    await createBrowserPlatform().copyImageToClipboard(blob)

    const calls = write.mock.calls as unknown as Array<[Array<InstanceType<typeof FakeClipboardItem>>]>
    expect(calls).toHaveLength(1)
    expect(calls[0]![0][0]!.data['image/png']).toBe(blob)
  })

  it('copyImageToClipboard throws when the async clipboard API is unavailable', async () => {
    vi.stubGlobal('navigator', {} as unknown as Navigator)
    await expect(createBrowserPlatform().copyImageToClipboard(new Blob(['x']))).rejects.toThrow(
      'clipboard image write is unavailable',
    )
  })

  it('copyText writes the text through navigator.clipboard.writeText', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>()
    writeText.mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } } as unknown as Navigator)

    await expect(createBrowserPlatform().copyText('hello clipboard')).resolves.toBeUndefined()
    expect(writeText).toHaveBeenCalledWith('hello clipboard')
  })

  it('copyText throws an English error when the clipboard API is unavailable or rejects', async () => {
    vi.stubGlobal('navigator', {} as unknown as Navigator)
    await expect(createBrowserPlatform().copyText('x')).rejects.toThrow(
      'clipboard text write is unavailable in this environment',
    )

    const rejecting = vi.fn<(text: string) => Promise<void>>()
    rejecting.mockRejectedValue(new DOMException('denied', 'NotAllowedError'))
    vi.stubGlobal('navigator', { clipboard: { writeText: rejecting } } as unknown as Navigator)
    await expect(createBrowserPlatform().copyText('x')).rejects.toThrow('clipboard text write failed')
  })

  it('notify constructs a Notification when permission is granted', async () => {
    const constructed: Array<{ title: string; options: unknown }> = []
    class FakeNotification {
      static permission = 'granted'
      constructor(title: string, options?: NotificationOptions) {
        constructed.push({ title, options })
      }
    }
    vi.stubGlobal('Notification', FakeNotification as unknown as typeof Notification)
    const platform = createBrowserPlatform()
    await platform.notify('hello')
    await platform.notify('hello', 'body text')
    expect(constructed).toEqual([
      { title: 'hello', options: {} },
      { title: 'hello', options: { body: 'body text' } },
    ])
  })

  it('notify stays silent when permission is not granted', async () => {
    let constructedCount = 0
    class FakeNotification {
      static permission = 'denied'
      constructor() {
        constructedCount += 1
      }
    }
    vi.stubGlobal('Notification', FakeNotification as unknown as typeof Notification)
    await expect(createBrowserPlatform().notify('hello')).resolves.toBeUndefined()
    expect(constructedCount).toBe(0)
  })
})

describe('platform registry', () => {
  it('returns the cached browser implementation when nothing is set', () => {
    const first = getPlatform()
    expect(first.capabilities()).toEqual({
      desktop: false,
      systemNotifications: false,
      updates: false,
    })
    expect(getPlatform()).toBe(first)
  })

  it('returns the injected platform once set, and the browser one after reset', () => {
    const first = getPlatform()
    const injected = makeFakePlatform()
    setPlatform(injected)
    expect(getPlatform()).toBe(injected)
    resetPlatform()
    expect(getPlatform()).toBe(first)
  })
})

describe('runPlatformContract', () => {
  it('passes against a minimal fake platform', async () => {
    const fake = makeFakePlatform()
    await expect(runPlatformContract(fake)).resolves.toBeUndefined()
  })

  it('throws when a method is missing', async () => {
    const broken = makeFakePlatform() as unknown as Record<string, unknown>
    delete broken.revealInFolder
    await expect(runPlatformContract(broken as unknown as Platform)).rejects.toThrow(
      'platform method revealInFolder is missing or not a function',
    )
  })

  it('throws when copyText is missing (gap #7 made it a required method)', async () => {
    const broken = makeFakePlatform() as unknown as Record<string, unknown>
    delete broken.copyText
    await expect(runPlatformContract(broken as unknown as Platform)).rejects.toThrow(
      'platform method copyText is missing or not a function',
    )
  })

  it('throws when pickFilePath is missing (card R9.9 made it a required method)', async () => {
    const broken = makeFakePlatform() as unknown as Record<string, unknown>
    delete broken.pickFilePath
    await expect(runPlatformContract(broken as unknown as Platform)).rejects.toThrow(
      'platform method pickFilePath is missing or not a function',
    )
  })

  it('throws when windowControls is missing a sub-method', async () => {
    const broken = makeFakePlatform() as unknown as Record<string, unknown>
    broken.windowControls = () => ({
      minimize: async () => {},
      maximize: async () => {},
      close: undefined,
    })
    await expect(runPlatformContract(broken as unknown as Platform)).rejects.toThrow(
      'platform method windowControls().close is missing or not a function',
    )
  })

  it('throws when a promise-returning method rejects', async () => {
    const rejecting = makeFakePlatform()
    rejecting.checkForUpdate = async () => {
      throw new Error('boom')
    }
    await expect(runPlatformContract(rejecting)).rejects.toThrow(
      'platform method checkForUpdate did not resolve: Error: boom',
    )
  })
})
