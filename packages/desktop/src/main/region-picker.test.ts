import { describe, expect, it } from 'vitest'

import { IpcError, type CaptureFrameRegion } from '../ipc-contracts.js'
import type { LogicalRect } from './capture-frame.js'
import {
  DEFAULT_COMPOSITOR_DELAY_MS,
  jpegDataUrl,
  overlayRegionListener,
  pickRegion,
  regionFromDrag,
  regionFromOverlayMessage,
  setMainWindowHidden,
  type MainWindowHandleLike,
  type OverlayWindowLike,
  type RegionIpcEventLike,
  type RegionIpcLike,
} from './region-picker.js'

// Region picker (specs/qrsync R11, 2026-12-22 revision, E16e–E16g): structural
// fakes for the main window, the overlay window and the report channel — no
// Electron. Covers the hide → delay → capture → overlay → restore ORDER, the
// restore on every failure path, the exactly-once resolution, the drag math
// and the E16g hide/restore toggle.

const DISPLAY_BOUNDS: LogicalRect = { x: 0, y: 0, width: 1280, height: 800 }

function fakeMainWindow() {
  const calls: string[] = []
  const window: MainWindowHandleLike & { calls: string[] } = {
    calls,
    hide: () => {
      calls.push('hide')
    },
    show: () => {
      calls.push('show')
    },
    focus: () => {
      calls.push('focus')
    },
    isDestroyed: () => false,
  }
  return window
}

interface FakeOverlay extends OverlayWindowLike {
  calls: string[]
  lastUrl: string | null
  fireClosed(): void
  fireCrashed(): void
}

function fakeOverlay(options?: { loadError?: Error }): FakeOverlay {
  const calls: string[] = []
  const closed: Array<() => void> = []
  const crashed: Array<() => void> = []
  let destroyed = false
  const overlay: FakeOverlay = {
    calls,
    lastUrl: null,
    webContents: { id: 42 },
    setBounds: (bounds) => {
      calls.push(`setBounds:${JSON.stringify(bounds)}`)
    },
    show: () => {
      calls.push('show')
    },
    loadURL: async (url) => {
      overlay.lastUrl = url
      calls.push(url.startsWith('data:text/html;charset=utf-8,') ? 'loadURL:data-page' : `loadURL:${url}`)
      if (options?.loadError !== undefined) throw options.loadError
    },
    close: () => {
      if (destroyed) return
      destroyed = true
      calls.push('close')
      for (const handler of closed) handler()
    },
    isDestroyed: () => destroyed,
    onClosed: (handler) => {
      closed.push(handler)
    },
    onRenderCrashed: (handler) => {
      crashed.push(handler)
    },
    fireClosed: () => {
      for (const handler of closed) handler()
    },
    fireCrashed: () => {
      for (const handler of crashed) handler()
    },
  }
  return overlay
}

interface Harness {
  mainWindow: ReturnType<typeof fakeMainWindow>
  overlays: FakeOverlay[]
  delays: number[]
  captureCalls: number
  /** Resolves once the picker has bound the report channel — safe to dispatch. */
  whenBound(): Promise<void>
  dispatch(payload: unknown): void
  boundSender(): unknown
  pick(): Promise<CaptureFrameRegion | null>
}

function harness(options?: { captureError?: Error; loadError?: Error; delayMs?: number }): Harness {
  const mainWindow = fakeMainWindow()
  const overlays: FakeOverlay[] = []
  const delays: number[] = []
  let captureCalls = 0
  let handler: ((payload: unknown) => void) | null = null
  let boundSender: unknown = null
  let resolveBound!: () => void
  const bound = new Promise<void>((resolve) => {
    resolveBound = resolve
  })
  const pick = pickRegion({
    mainWindow,
    displayBounds: () => DISPLAY_BOUNDS,
    captureFrame: async () => {
      captureCalls += 1
      if (options?.captureError !== undefined) throw options.captureError
      return { jpeg: new Uint8Array([0xff, 0xd8]) }
    },
    createOverlay: () => {
      const overlay = fakeOverlay(options)
      overlays.push(overlay)
      return overlay
    },
    listenForRegion: (sender, boundHandler) => {
      boundSender = sender
      handler = boundHandler
      resolveBound()
      return () => {
        handler = null
      }
    },
    delay: async (ms) => {
      delays.push(ms)
    },
    ...(options?.delayMs === undefined ? {} : { compositorDelayMs: options.delayMs }),
    frameDataUrl: () => 'data:image/jpeg;base64,QUJD',
  })
  return {
    mainWindow,
    overlays,
    delays,
    get captureCalls() {
      return captureCalls
    },
    whenBound: () => bound,
    dispatch: (payload) => handler?.(payload),
    boundSender: () => boundSender,
    pick: () => pick,
  }
}

/** A drag over the full-display frame box: 25%..75% in both axes. */
const DRAG = {
  frame: { x: 0, y: 0, width: 1280, height: 800 },
  start: { x: 320, y: 200 },
  end: { x: 960, y: 600 },
}

describe('pickRegion — the happy drag (E16f)', () => {
  it('answers the normalized region and runs hide → delay → capture → overlay → close → restore in order', async () => {
    const h = harness()
    const pending = h.pick()
    await h.whenBound()
    h.dispatch(DRAG)
    await expect(pending).resolves.toEqual({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 })
    expect(h.delays).toEqual([DEFAULT_COMPOSITOR_DELAY_MS])
    expect(h.captureCalls).toBe(1)
    expect(h.overlays).toHaveLength(1)
    const overlay = h.overlays[0]
    if (overlay === undefined) throw new Error('overlay missing')
    // The overlay covers exactly the primary display, shows and loads the
    // self-contained data page, and closes before the main window returns.
    expect(overlay.calls).toEqual([
      `setBounds:${JSON.stringify(DISPLAY_BOUNDS)}`,
      'show',
      'loadURL:data-page',
      'close',
    ])
    expect(overlay.lastUrl?.startsWith('data:text/html;charset=utf-8,')).toBe(true)
    expect(overlay.lastUrl?.includes(encodeURIComponent('data:image/jpeg;base64,QUJD'))).toBe(true)
    // Hidden first, restored (show + focus) last.
    expect(h.mainWindow.calls).toEqual(['hide', 'show', 'focus'])
  })

  it('binds the report channel to the overlay webContents it created', async () => {
    const h = harness()
    const pending = h.pick()
    await h.whenBound()
    h.dispatch(DRAG)
    await pending
    expect(h.boundSender()).toEqual({ id: 42 })
    expect(h.boundSender()).toBe(h.overlays[0]?.webContents)
  })

  it('honours an injected compositor delay', async () => {
    const h = harness({ delayMs: 40 })
    const pending = h.pick()
    await h.whenBound()
    h.dispatch(DRAG)
    await pending
    expect(h.delays).toEqual([40])
  })

  it('maps a drag from any corner to the same region', async () => {
    const h = harness()
    const pending = h.pick()
    await h.whenBound()
    h.dispatch({ ...DRAG, start: DRAG.end, end: DRAG.start })
    await expect(pending).resolves.toEqual({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 })
  })

  it('clamps a drag that reaches past the frame edges into the frame', async () => {
    const h = harness()
    const pending = h.pick()
    await h.whenBound()
    h.dispatch({ ...DRAG, start: { x: -200, y: -100 }, end: { x: 1480, y: 900 } })
    await expect(pending).resolves.toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })
})

describe('pickRegion — cancellations answer null (E16f)', () => {
  it('Esc (a null report) cancels and still closes and restores', async () => {
    const h = harness()
    const pending = h.pick()
    await h.whenBound()
    h.dispatch(null)
    await expect(pending).resolves.toBeNull()
    expect(h.mainWindow.calls).toEqual(['hide', 'show', 'focus'])
    expect(h.overlays[0]?.calls).toContain('close')
  })

  it('a click without drag (a zero-size drag) cancels', async () => {
    const h = harness()
    const pending = h.pick()
    await h.whenBound()
    h.dispatch({ ...DRAG, start: { x: 320, y: 200 }, end: { x: 320, y: 200 } })
    await expect(pending).resolves.toBeNull()
  })

  it('a drag below the usable threshold cancels (E16f)', async () => {
    const h = harness()
    const pending = h.pick()
    await h.whenBound()
    h.dispatch({ ...DRAG, start: { x: 0, y: 0 }, end: { x: 20, y: 600 } })
    await expect(pending).resolves.toBeNull()
  })

  it('a malformed report cancels instead of throwing', async () => {
    const h = harness()
    const pending = h.pick()
    await h.whenBound()
    h.dispatch({ frame: 'nope', start: {}, end: null })
    await expect(pending).resolves.toBeNull()
  })

  it('the overlay closing without a message cancels', async () => {
    const h = harness()
    const pending = h.pick()
    await h.whenBound()
    h.overlays[0]?.fireClosed()
    await expect(pending).resolves.toBeNull()
    expect(h.mainWindow.calls).toEqual(['hide', 'show', 'focus'])
  })

  it('a crashed overlay renderer closes the window and cancels', async () => {
    const h = harness()
    const pending = h.pick()
    await h.whenBound()
    h.overlays[0]?.fireCrashed()
    await expect(pending).resolves.toBeNull()
    expect(h.overlays[0]?.calls).toEqual([
      `setBounds:${JSON.stringify(DISPLAY_BOUNDS)}`,
      'show',
      'loadURL:data-page',
      'close',
    ])
    expect(h.mainWindow.calls).toEqual(['hide', 'show', 'focus'])
  })
})

describe('pickRegion — failures restore the main window', () => {
  it('a failed capture rejects with the capture error and never creates an overlay', async () => {
    const h = harness({
      captureError: new IpcError('CAPTURE_FAILED', 'screen capture returned an empty image'),
    })
    await expect(h.pick()).rejects.toMatchObject({
      code: 'CAPTURE_FAILED',
      message: 'screen capture returned an empty image',
    })
    expect(h.overlays).toHaveLength(0)
    expect(h.mainWindow.calls).toEqual(['hide', 'show', 'focus'])
  })

  it('a throwing overlay load rejects with CAPTURE_FAILED, closes the overlay and restores', async () => {
    const h = harness({ loadError: new Error('data url too large') })
    await expect(h.pick()).rejects.toMatchObject({
      code: 'CAPTURE_FAILED',
      message: 'region selection failed: data url too large',
    })
    expect(h.overlays[0]?.calls).toEqual([
      `setBounds:${JSON.stringify(DISPLAY_BOUNDS)}`,
      'show',
      'loadURL:data-page',
      'close',
    ])
    expect(h.mainWindow.calls).toEqual(['hide', 'show', 'focus'])
  })
})

describe('pickRegion — resolves exactly once', () => {
  it('a late report after the window closed cannot override the answer', async () => {
    const h = harness()
    const pending = h.pick()
    await h.whenBound()
    h.dispatch(DRAG)
    h.dispatch(null)
    await expect(pending).resolves.toEqual({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 })
    // One close, one restore — not one per settle attempt.
    expect(h.mainWindow.calls).toEqual(['hide', 'show', 'focus'])
    expect(h.overlays[0]?.calls.filter((call) => call === 'close')).toHaveLength(1)
  })

  it('a report racing the closed event resolves through the closed path only once', async () => {
    const h = harness()
    const pending = h.pick()
    await h.whenBound()
    h.overlays[0]?.fireClosed()
    h.dispatch(DRAG)
    await expect(pending).resolves.toBeNull()
    expect(h.mainWindow.calls).toEqual(['hide', 'show', 'focus'])
  })
})

describe('regionFromDrag — the rectangle math (E16f)', () => {
  const frame = { x: 0, y: 0, width: 100, height: 100 }

  it('maps a drag relative to the frame box', () => {
    expect(regionFromDrag({ x: 10, y: 20, width: 100, height: 100 }, { x: 35, y: 45 }, { x: 85, y: 95 })).toEqual({
      x: 0.25,
      y: 0.25,
      w: 0.5,
      h: 0.5,
    })
  })

  it('accepts a drag of exactly 2% of the frame width and height', () => {
    expect(regionFromDrag(frame, { x: 0, y: 0 }, { x: 2, y: 2 })).toEqual({ x: 0, y: 0, w: 0.02, h: 0.02 })
  })

  it('cancels just below the threshold — in width or in height', () => {
    expect(regionFromDrag(frame, { x: 0, y: 0 }, { x: 1.99, y: 2 })).toBeNull()
    expect(regionFromDrag(frame, { x: 0, y: 0 }, { x: 2, y: 1.99 })).toBeNull()
    expect(regionFromDrag(frame, { x: 40, y: 40 }, { x: 40.5, y: 90 })).toBeNull()
  })

  it('clamps each edge into the frame independently', () => {
    const region = regionFromDrag(frame, { x: -50, y: 90 }, { x: 40, y: 150 })
    expect(region?.x).toBe(0)
    expect(region?.y).toBeCloseTo(0.9, 12)
    expect(region?.w).toBeCloseTo(0.4, 12)
    expect(region?.h).toBeCloseTo(0.1, 12)
  })

  it('answers null for a fully outside or degenerate drag', () => {
    expect(regionFromDrag(frame, { x: -30, y: -30 }, { x: -10, y: -10 })).toBeNull()
    expect(regionFromDrag(frame, { x: 10, y: 10 }, { x: 10, y: 50 })).toBeNull()
  })

  it('answers null without a usable frame box or finite corners', () => {
    expect(regionFromDrag({ x: 0, y: 0, width: 0, height: 100 }, { x: 0, y: 0 }, { x: 5, y: 5 })).toBeNull()
    expect(regionFromDrag(frame, { x: Number.NaN, y: 0 }, { x: 5, y: 5 })).toBeNull()
    expect(regionFromDrag(frame, { x: 0, y: Number.POSITIVE_INFINITY }, { x: 5, y: 5 })).toBeNull()
  })
})

describe('regionFromOverlayMessage — the overlay report', () => {
  it('maps a well-formed drag report onto the normalized region', () => {
    expect(regionFromOverlayMessage(DRAG)).toEqual({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 })
  })

  it.each([null, undefined, 'junk', 42, {}, { frame: DRAG.frame }, { start: DRAG.start, end: DRAG.end }, { frame: null, start: DRAG.start, end: DRAG.end }])(
    'answers null for %j',
    (payload) => {
      expect(regionFromOverlayMessage(payload)).toBeNull()
    },
  )
})

describe('setMainWindowHidden — E16g', () => {
  it('hides for true', () => {
    const window = fakeMainWindow()
    setMainWindowHidden(window, true)
    expect(window.calls).toEqual(['hide'])
  })

  it('restores and focuses for false', () => {
    const window = fakeMainWindow()
    setMainWindowHidden(window, false)
    expect(window.calls).toEqual(['show', 'focus'])
  })

  it('is a no-op without a window or with a destroyed one', () => {
    setMainWindowHidden(null, true)
    const destroyed = fakeMainWindow()
    destroyed.isDestroyed = () => true
    setMainWindowHidden(destroyed, false)
    expect(destroyed.calls).toEqual([])
  })
})

describe('overlayRegionListener — only the overlay webContents may report', () => {
  function fakeIpc(): RegionIpcLike & { dispatch(sender: unknown, payload: unknown): void } {
    let listener: ((event: RegionIpcEventLike, payload: unknown) => void) | null = null
    return {
      on: (_channel, bound) => {
        listener = bound
      },
      removeListener: () => {
        listener = null
      },
      dispatch: (sender, payload) => listener?.({ sender }, payload),
    }
  }

  it('delivers payloads from the bound sender', () => {
    const ipc = fakeIpc()
    const received: unknown[] = []
    const sender = { id: 42 }
    const stop = overlayRegionListener(ipc, 'platform:regionSelected', sender, (payload) => received.push(payload))
    ipc.dispatch(sender, DRAG)
    expect(received).toEqual([DRAG])
    stop()
    ipc.dispatch(sender, DRAG)
    expect(received).toEqual([DRAG])
  })

  it('ignores every other sender', () => {
    const ipc = fakeIpc()
    const received: unknown[] = []
    overlayRegionListener(ipc, 'platform:regionSelected', { id: 42 }, (payload) => received.push(payload))
    ipc.dispatch({ id: 7 }, DRAG)
    ipc.dispatch(null, DRAG)
    expect(received).toEqual([])
  })
})

describe('jpegDataUrl', () => {
  it('encodes the JPEG bytes as a data URL', () => {
    expect(jpegDataUrl(new Uint8Array([1, 2, 3]))).toBe('data:image/jpeg;base64,AQID')
  })
})
