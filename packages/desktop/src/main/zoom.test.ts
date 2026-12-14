import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { attachZoomReapply, createFileZoomStore, createZoomControl, normalizeZoomFactor, type ZoomStorePort } from './zoom.js'

// Window zoom factor control (card U19, specs/desktop R25 — Cherry Studio's
// app.adjust_zoom main-process contract, src/main/utils/zoom.ts, AGPL-3.0
// read-only reference): the factor lives in the main process, clamps to
// [0.5, 2.0], steps by 0.1, resets to 1, persists, and lands on every
// window's webContents. On the old code no such control exists — every test
// below fails against it.

function memoryStore(initial: number): ZoomStorePort & { written: number[] } {
  let value = initial
  const written: number[] = []
  return {
    written,
    read: () => value,
    write: (factor) => {
      value = factor
      // Record the persisted sequence for the persistence assertions.
      written.push(factor)
    },
  }
}

function fakeWindow() {
  const calls: number[] = []
  return {
    calls,
    webContents: { setZoomFactor: (factor: number) => void calls.push(factor) },
  }
}

describe('normalizeZoomFactor', () => {
  it('accepts in-range factors and clamps everything else into [0.5, 2]', () => {
    expect(normalizeZoomFactor(1.25)).toBe(1.25)
    expect(normalizeZoomFactor(0.5)).toBe(0.5)
    expect(normalizeZoomFactor(2)).toBe(2)
    expect(normalizeZoomFactor(0.1)).toBe(0.5)
    expect(normalizeZoomFactor(3)).toBe(2)
    expect(normalizeZoomFactor(Number.NaN)).toBe(1)
    expect(normalizeZoomFactor(undefined)).toBe(1)
    expect(normalizeZoomFactor('1.5')).toBe(1)
  })
})

describe('createZoomControl', () => {
  it('adjust steps by delta, clamps, applies to every window and persists', () => {
    const store = memoryStore(1)
    const control = createZoomControl({ store })
    const a = fakeWindow()
    const b = fakeWindow()
    expect(control.adjust({ delta: 0.2 }, [a, b])).toBe(1.2)
    expect(a.calls).toEqual([1.2])
    expect(b.calls).toEqual([1.2])
    expect(store.read()).toBe(1.2)
    expect(store.written).toEqual([1.2])
    // The upper clamp holds: no further application, no further write.
    expect(control.adjust({ delta: 2 }, [a])).toBe(1.2)
    expect(a.calls).toEqual([1.2])
    expect(store.read()).toBe(1.2)
    expect(store.written).toEqual([1.2])
  })

  it('reset returns to 1 on all windows and persists 1', () => {
    const store = memoryStore(1.5)
    const control = createZoomControl({ store })
    const win = fakeWindow()
    expect(control.adjust({ delta: 0, reset: true }, [win])).toBe(1)
    expect(win.calls).toEqual([1])
    expect(store.read()).toBe(1)
    expect(store.written).toEqual([1])
  })

  it('delta 0 is a read: no application, no write, current factor returned', () => {
    const store = memoryStore(1.3)
    const control = createZoomControl({ store })
    const win = fakeWindow()
    expect(control.adjust({ delta: 0 }, [win])).toBe(1.3)
    expect(win.calls).toEqual([])
    expect(store.read()).toBe(1.3)
  })

  it('applyTo paints the stored factor onto one window (window creation)', () => {
    const store = memoryStore(0.8)
    const control = createZoomControl({ store })
    const win = fakeWindow()
    control.applyTo(win)
    expect(win.calls).toEqual([0.8])
  })

  it('an unreadable store (corrupt persistence) falls back to 1', () => {
    const store: ZoomStorePort = { read: () => Number.NaN, write: () => {} }
    const control = createZoomControl({ store })
    expect(control.current()).toBe(1)
  })
})

describe('attachZoomReapply (Electron bug workarounds mirrored from Cherry)', () => {
  type Handler = () => void
  function fakeZoomWindow() {
    const applied: number[] = []
    const listeners = new Map<string, Set<Handler>>()
    return {
      applied,
      webContents: { setZoomFactor: (factor: number) => void applied.push(factor) },
      on: (event: string, handler: Handler) => {
        const set = listeners.get(event) ?? new Set<Handler>()
        set.add(handler)
        listeners.set(event, set)
      },
      fire(event: string): void {
        for (const handler of listeners.get(event) ?? []) handler()
      },
    }
  }

  it('re-applies the stored factor on will-resize, restore and did-navigate-in-page', () => {
    const store = memoryStore(1.4)
    const win = fakeZoomWindow()
    attachZoomReapply(win, () => store.read())
    win.fire('will-resize')
    win.fire('restore')
    win.fire('did-navigate-in-page')
    expect(win.applied).toEqual([1.4, 1.4, 1.4])
  })

  it('re-applies on resize only when the Linux workaround is requested', () => {
    const store = memoryStore(1.1)
    const win = fakeZoomWindow()
    attachZoomReapply(win, () => store.read(), { linux: false })
    win.fire('resize')
    expect(win.applied).toEqual([])
    const linuxWin = fakeZoomWindow()
    attachZoomReapply(linuxWin, () => store.read(), { linux: true })
    linuxWin.fire('resize')
    expect(linuxWin.applied).toEqual([1.1])
  })

  it('reads the factor lazily on every event', () => {
    let factor = 1
    const win = fakeZoomWindow()
    const read = vi.fn(() => factor)
    attachZoomReapply(win, read)
    win.fire('will-resize')
    factor = 1.7
    win.fire('will-resize')
    expect(win.applied).toEqual([1, 1.7])
  })
})

describe('createFileZoomStore (userData persistence, R25)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'infinia-zoom-test-'))

  afterEach(() => {
    rmSync(join(dir, 'zoom.json'), { force: true })
  })

  it('persists the factor as JSON and reads it back', () => {
    const path = join(dir, 'zoom.json')
    const store = createFileZoomStore(path)
    expect(store.read()).toBe(1)
    store.write(1.25)
    expect(store.read()).toBe(1.25)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ zoomFactor: 1.25 })
    // A second control instance (next boot) reads the persisted value.
    expect(createFileZoomStore(path).read()).toBe(1.25)
  })

  it('falls back to 1 on a corrupt or foreign file', () => {
    const path = join(dir, 'zoom.json')
    writeFileSync(path, 'not json at all', 'utf8')
    expect(createFileZoomStore(path).read()).toBe(1)
    writeFileSync(path, '{"zoomFactor":"huge"}', 'utf8')
    expect(createFileZoomStore(path).read()).toBe(1)
  })
})
