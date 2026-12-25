// E234/E237 (specs/web R122 ①, card R7.1): the macOS window-controls
// geometry mapping and its live hook. (a) a host without the overlay API
// stays `unsupported` (the CSS env() fallback reserve), (b) a hidden overlay
// (native fullscreen) means no leading controls, (c) a visible overlay with
// an area reaching the right edge yields the measured leading width, a
// `geometrychange` re-read follows, and resize transients (height 0, area
// short of the right edge) report "no decision".
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  macControlsGeometryOf,
  useMacWindowControls,
  type WindowControlsOverlayLike,
} from './macWindowControls.js'
import { installWindowControlsOverlay, type FakeOverlayState } from '../test/windowControlsOverlay.js'

const NAVIGATOR = navigator as Navigator & { windowControlsOverlay?: WindowControlsOverlayLike }

afterEach(() => {
  // No helper installed in the pure-mapping tests; harmless when absent.
  delete (navigator as Navigator & { windowControlsOverlay?: unknown }).windowControlsOverlay
})

/** A bare overlay object for the pure mapping (no listeners needed). */
function overlayOf(state: FakeOverlayState): WindowControlsOverlayLike {
  const target = new EventTarget() as WindowControlsOverlayLike
  Object.defineProperty(target, 'visible', { value: state.visible })
  target.getTitlebarAreaRect = () => ({ ...state.rect })
  return target
}

const INNER_WIDTH = 1280

describe('macControlsGeometryOf (E234)', () => {
  it('maps a visible overlay whose area reaches the right edge to the leading width', () => {
    const geometry = macControlsGeometryOf(
      overlayOf({ visible: true, rect: { x: 88, width: INNER_WIDTH - 88, height: 40 } }),
      INNER_WIDTH,
    )
    expect(geometry).toEqual({ kind: 'leading', width: 88, height: 40 })
  })

  it('maps a hidden overlay (native fullscreen) to no leading controls', () => {
    expect(
      macControlsGeometryOf(
        overlayOf({ visible: false, rect: { x: 0, width: INNER_WIDTH, height: 40 } }),
        INNER_WIDTH,
      ),
    ).toEqual({ kind: 'hidden' })
  })

  it('reports no decision while the title-bar height is 0', () => {
    expect(
      macControlsGeometryOf(
        overlayOf({ visible: true, rect: { x: 88, width: INNER_WIDTH - 88, height: 0 } }),
        INNER_WIDTH,
      ),
    ).toBeNull()
  })

  it('reports no decision when the area does not reach the right edge (resize transient)', () => {
    expect(
      macControlsGeometryOf(
        overlayOf({ visible: true, rect: { x: 88, width: INNER_WIDTH - 300, height: 40 } }),
        INNER_WIDTH,
      ),
    ).toBeNull()
  })
})

describe('useMacWindowControls (E234/E237)', () => {
  let overlay: ReturnType<typeof installWindowControlsOverlay> | null = null

  afterEach(() => {
    overlay?.remove()
    overlay = null
  })

  it('stays unsupported when the host has no overlay API (jsdom default)', () => {
    const { result } = renderHook(() => useMacWindowControls(true))
    expect(result.current).toEqual({ kind: 'unsupported' })
  })

  it('reports hidden while the overlay is not visible (E234 form b)', () => {
    overlay = installWindowControlsOverlay({ visible: false, rect: { x: 0, width: INNER_WIDTH, height: 40 } })
    const { result } = renderHook(() => useMacWindowControls(true))
    expect(result.current).toEqual({ kind: 'hidden' })
  })

  it('measures the leading geometry and follows geometrychange to hidden (E234 c → E237)', () => {
    overlay = installWindowControlsOverlay({
      visible: true,
      rect: { x: 88, width: window.innerWidth - 88, height: 40 },
    })
    const { result } = renderHook(() => useMacWindowControls(true))
    expect(result.current).toEqual({ kind: 'leading', width: 88, height: 40 })
    // E237: macOS native fullscreen — the overlay goes invisible, the
    // reserve must drop.
    act(() => {
      overlay?.set({ visible: false, rect: { x: 0, width: window.innerWidth, height: 40 } })
    })
    expect(result.current).toEqual({ kind: 'hidden' })
  })

  it('keeps the last usable reading through a resize transient', () => {
    overlay = installWindowControlsOverlay({
      visible: true,
      rect: { x: 88, width: window.innerWidth - 88, height: 40 },
    })
    const { result } = renderHook(() => useMacWindowControls(true))
    expect(result.current).toEqual({ kind: 'leading', width: 88, height: 40 })
    // Native resize transient: the area momentarily misses the right edge.
    act(() => {
      overlay?.set({ visible: true, rect: { x: 88, width: window.innerWidth - 300, height: 40 } })
    })
    expect(result.current).toEqual({ kind: 'leading', width: 88, height: 40 })
  })

  // E238 (2026-12-22, the fourth traffic-lights regression): a FIRST reading
  // that lands on a resize transient must never be read as "no traffic
  // lights" — that put the avatar under the lights until a usable reading
  // came, and none comes while the transient persists.
  it('falls back to the env() reserve when the first reading is a transient (E238)', () => {
    overlay = installWindowControlsOverlay({
      visible: true,
      rect: { x: 88, width: window.innerWidth - 300, height: 40 },
    })
    const { result } = renderHook(() => useMacWindowControls(true))
    expect(result.current).toEqual({ kind: 'unsupported' })
    // The transient persists across a resize: still never "hidden".
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(result.current).toEqual({ kind: 'unsupported' })
    // A usable reading replaces the fallback reserve.
    act(() => {
      overlay?.set({ visible: true, rect: { x: 88, width: window.innerWidth - 88, height: 40 } })
    })
    expect(result.current).toEqual({ kind: 'leading', width: 88, height: 40 })
  })

  it('falls back to the env() reserve when the first reading has height 0 (E238)', () => {
    overlay = installWindowControlsOverlay({ visible: true, rect: { x: 88, width: window.innerWidth - 88, height: 0 } })
    const { result } = renderHook(() => useMacWindowControls(true))
    expect(result.current).toEqual({ kind: 'unsupported' })
  })

  it('never reads the overlay while disabled', () => {
    const overlayLike = overlayOf({ visible: true, rect: { x: 88, width: INNER_WIDTH - 88, height: 40 } })
    const addSpy = vi.spyOn(overlayLike, 'addEventListener')
    NAVIGATOR.windowControlsOverlay = overlayLike
    const { result } = renderHook(() => useMacWindowControls(false))
    expect(result.current).toEqual({ kind: 'unsupported' })
    expect(addSpy).not.toHaveBeenCalled()
  })
})
