import { afterEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => {
  const state = {
    resized: [] as number[],
    trayImages: [] as { source: string; template: boolean; isEmpty(): boolean }[],
    tooltips: [] as string[],
  }
  class FakeImage {
    template = false

    constructor(
      public source: string,
      readonly height = 512,
    ) {}
    resize({ height }: { height: number }) {
      state.resized.push(height)
      return new FakeImage(`${this.source}@${height}`, height)
    }
    toDataURL() {
      return this.source
    }
    addRepresentation({ dataURL }: { scaleFactor: number; dataURL: string }) {
      this.source = `${this.source}+${dataURL}`
    }
    setTemplateImage(value: boolean) {
      this.template = value
    }
    isEmpty() {
      return this.source === 'empty'
    }
  }
  return {
    state,
    nativeImage: { createFromPath: (path: string) => new FakeImage(path) },
    Tray: class {
      constructor(image: FakeImage) {
        state.trayImages.push(image)
      }
      setToolTip(text: string) {
        state.tooltips.push(text)
      }
      setContextMenu() {}
    },
    Menu: { buildFromTemplate: () => ({}) },
  }
})

vi.mock('electron', () => electron)

function setPlatform(value: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value, configurable: true })
}

const { createTray } = await import('./tray.js')

describe('createTray (specs/desktop R20: the tray shows an icon)', () => {
  const actions = { onOpen: vi.fn(), onCheckUpdates: vi.fn(), onQuit: vi.fn() }

  const realPlatform = process.platform

  afterEach(() => {
    setPlatform(realPlatform)
  })

  it('macOS: the monochrome mark as a template image the menu bar recolours', () => {
    // The branch is chosen by the platform: say so instead of relying on the host.
    setPlatform('darwin')

    createTray(actions)

    const image = electron.state.trayImages.at(-1)
    expect(image?.source).toMatch(/trayTemplate\.png$/)
    expect(image?.template).toBe(true)
    expect(electron.state.tooltips).toEqual(['Infinia'])
  })

  it.each(['win32', 'linux'] as NodeJS.Platform[])('%s: the coloured app icon with 2x and 1x representations', (platform) => {
    setPlatform(platform)

    createTray(actions)

    const image = electron.state.trayImages.at(-1)
    expect(image?.source).toMatch(/icon\.png@32\+.*icon\.png@16$/)
    expect(image?.template).toBe(false)
  })
})
