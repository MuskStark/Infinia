// U2 zoom store (specs/web/SPEC.md R71): the 缩放 row drives a document-level
// zoom factor (0.5–2.0, 0.1 steps — Cherry's app.adjust_zoom contract).
// Card U19 / R119 switches the mechanism to Cherry's own: on the desktop
// shell the factor is the window zoom factor owned by the main process
// (`platform:adjustZoom` → webContents.setZoomFactor, applied at window
// creation and on change) — the renderer never paints CSS zoom there. In a
// plain browser the CSS-zoom fallback persists locally and compensates the
// viewport-unit heights through `--app-zoom`.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  adjustZoom,
  applyZoom,
  initZoom,
  ZOOM_MAX,
  ZOOM_MIN,
  useZoomStore,
} from './zoom.js'

afterEach(() => {
  useZoomStore.getState().setZoom(1)
  applyZoom(1)
  document.documentElement.style.removeProperty('zoom')
  document.documentElement.style.removeProperty('--app-zoom')
  delete (window as { infiniaDesktop?: unknown }).infiniaDesktop
})

describe('zoom (browser fallback)', () => {
  it('applies the factor through the zoom property', () => {
    applyZoom(1.1)
    expect(document.documentElement.style.getPropertyValue('zoom')).toBe('1.1')
    // applyZoom also writes the `--app-zoom` compensation variable alongside
    // (R119) so viewport-filling containers divide by the active factor —
    // jsdom cannot store custom properties on inline style, so that half is
    // verified in the real-browser measurement pass, not here.
  })

  it('the default factor clears the property (no zoom override)', () => {
    applyZoom(1.1)
    applyZoom(1)
    expect(document.documentElement.style.getPropertyValue('zoom')).toBe('')
  })

  it('adjustZoom steps by 0.1 within the clamp', () => {
    expect(adjustZoom(0.1)).toBe(1.1)
    expect(adjustZoom(-0.1)).toBe(1)
    for (let i = 0; i < 30; i += 1) adjustZoom(0.1)
    expect(useZoomStore.getState().zoom).toBe(ZOOM_MAX)
    expect(ZOOM_MAX).toBe(2)
    for (let i = 0; i < 40; i += 1) adjustZoom(-0.1)
    expect(useZoomStore.getState().zoom).toBe(ZOOM_MIN)
    expect(ZOOM_MIN).toBe(0.5)
  })

  it('adjustZoom(0, reset) returns to 1', () => {
    adjustZoom(0.3)
    expect(adjustZoom(0, true)).toBe(1)
    expect(document.documentElement.style.getPropertyValue('zoom')).toBe('')
  })
})

/** A recording desktop bridge whose adjustZoom answers with `factor`. */
function installBridge(factor: number): { calls: Array<{ delta: number; reset?: boolean | undefined }> } {
  const calls: Array<{ delta: number; reset?: boolean | undefined }> = []
  ;(window as { infiniaDesktop?: unknown }).infiniaDesktop = {
    bootstrap: () => Promise.resolve({ token: 't', port: 1, pid: 1 }),
    pickFiles: () => Promise.resolve([]),
    pickDirectory: () => Promise.resolve(null),
    openExternal: () => Promise.resolve(),
    revealInFolder: () => Promise.resolve(true),
    copyImageToClipboard: () => Promise.resolve(),
    copyText: () => Promise.resolve(),
    notify: () => Promise.resolve(),
    windowControls: () => ({ minimize: () => Promise.resolve(), maximize: () => Promise.resolve(), close: () => Promise.resolve() }),
    restartBackend: () => Promise.resolve(),
    updateCheck: () => Promise.resolve({ currentVersion: '1.0.0', status: 'idle' }),
    capabilities: () => ({ desktop: true, systemNotifications: true, updates: true }),
    setUnreadCount: () => Promise.resolve(),
    onUpdateState: () => () => {},
    onBackendState: () => () => {},
    adjustZoom: (delta: number, reset?: boolean) => {
      calls.push({ delta, reset })
      return Promise.resolve(factor)
    },
  }
  return { calls }
}

describe('zoom on the desktop bridge (card U19, R119 — Cherry mechanism)', () => {
  it('never paints CSS zoom on the document root; scaling is the window zoom factor', () => {
    installBridge(1.25)
    applyZoom(1.25)
    expect(document.documentElement.style.getPropertyValue('zoom')).toBe('')
    expect(document.documentElement.style.getPropertyValue('--app-zoom')).toBe('')
  })

  it('initZoom reads the effective factor from the main process (Cherry: delta 0)', async () => {
    const { calls } = installBridge(1.25)
    useZoomStore.getState().setZoom(1)
    const dispose = initZoom()
    await Promise.resolve()
    await Promise.resolve()
    expect(calls).toEqual([{ delta: 0, reset: undefined }])
    expect(useZoomStore.getState().zoom).toBe(1.25)
    dispose()
  })

  it('adjustZoom relays the intent to the bridge and adopts the returned factor', async () => {
    const { calls } = installBridge(1.3)
    const shown = adjustZoom(0.1)
    expect(shown).toBe(1) // optimistic: the local value only moves on the answer
    await Promise.resolve()
    await Promise.resolve()
    expect(calls).toEqual([{ delta: 0.1, reset: false }])
    expect(useZoomStore.getState().zoom).toBe(1.3)
    // The root carries no CSS zoom on the desktop shell.
    expect(document.documentElement.style.getPropertyValue('zoom')).toBe('')
  })

  it('adjustZoom relays reset as reset:true', async () => {
    const { calls } = installBridge(1)
    adjustZoom(0, true)
    await Promise.resolve()
    await Promise.resolve()
    expect(calls).toEqual([{ delta: 0, reset: true }])
    expect(useZoomStore.getState().zoom).toBe(1)
  })

  // E233 (specs/desktop R27, card R7.1): a preload built before `adjustZoom`
  // shipped lacks the method — the zoom row must fall back to the browser
  // CSS-zoom path instead of crashing or silently doing nothing.
  it('falls back to the CSS zoom path when the stale preload lacks adjustZoom (E233)', () => {
    installBridge(1.25)
    delete (window as { infiniaDesktop?: Record<string, unknown> }).infiniaDesktop?.adjustZoom
    adjustZoom(0.1)
    expect(document.documentElement.style.getPropertyValue('zoom')).toBe('1.1')
    expect(useZoomStore.getState().zoom).toBe(1.1)
  })
})
