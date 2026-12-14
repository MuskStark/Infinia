/**
 * Test helper for the Window Controls Overlay API (specs/web R122, card
 * R7.1): defines `navigator.windowControlsOverlay` as an `EventTarget` whose
 * `visible` getter and `getTitlebarAreaRect()` read the installed state — a
 * fresh rect object per call, because the geometry guard relies on fresh
 * readings. `set()` assigns and dispatches `geometrychange`; `remove()`
 * deletes the property so later tests see the jsdom default (no overlay
 * API). Every test that installs it must call `remove()` in `afterEach`.
 */
import type { WindowControlsOverlayLike } from '../desktop/macWindowControls.js'

export interface FakeOverlayState {
  visible: boolean
  rect: { x: number; width: number; height: number }
}

class FakeWindowControlsOverlay extends EventTarget implements WindowControlsOverlayLike {
  private state: FakeOverlayState

  constructor(state: FakeOverlayState) {
    super()
    this.state = state
  }

  get visible(): boolean {
    return this.state.visible
  }

  getTitlebarAreaRect(): { x: number; width: number; height: number } {
    return { ...this.state.rect }
  }

  /** Replaces the state and notifies `geometrychange` listeners. */
  install(next: FakeOverlayState): void {
    this.state = next
    this.dispatchEvent(new Event('geometrychange'))
  }
}

export function installWindowControlsOverlay(state: FakeOverlayState): {
  set(next: FakeOverlayState): void
  remove(): void
} {
  const overlay = new FakeWindowControlsOverlay(state)
  ;(navigator as Navigator & { windowControlsOverlay?: WindowControlsOverlayLike }).windowControlsOverlay = overlay
  return {
    set(next: FakeOverlayState): void {
      overlay.install(next)
    },
    remove(): void {
      delete (navigator as Navigator & { windowControlsOverlay?: unknown }).windowControlsOverlay
    },
  }
}
