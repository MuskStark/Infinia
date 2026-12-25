/*
 * Leading window-controls geometry on macOS (specs/web R122, card R7.1).
 *
 * Ported from Cherry Studio
 * `src/renderer/components/layout/AppShellTabBar.tsx` and
 * `src/renderer/hooks/useNativeFullscreen.ts`
 * (e76eae5161eeea64fb54c5387798d34631b74a25, AGPL-3.0): reading
 * `navigator.windowControlsOverlay.getTitlebarAreaRect()` in a layout effect,
 * requiring a visible overlay with a title-bar height, deriving the leading
 * reserve from the area width so a native resize (which shifts x and rounds
 * width) does not make it wobble, re-reading on `geometrychange` and window
 * `resize`, and dropping the reserve while macOS native fullscreen hides the
 * traffic lights.
 * Modified by Infinia, 2026: the mapping is a pure function
 * (`macControlsGeometryOf`) that reports "no decision" on the resize
 * transient instead of keeping state implicitly; the result has a third
 * `unsupported` kind so a host without the overlay API can fall back to the
 * CSS `env()` reserve, and the fullscreen state comes from the overlay's own
 * visibility (this repo has no fullscreen IPC channel).
 */
import { useLayoutEffect, useState } from 'react'

/** Chromium's Window Controls Overlay API; not in TypeScript's DOM lib yet. */
export interface WindowControlsOverlayLike extends EventTarget {
  readonly visible: boolean
  getTitlebarAreaRect(): { x: number; width: number; height: number }
}

export type MacControlsGeometry =
  /** The host exposes no overlay API: use the CSS `env(titlebar-area-x, …)` reserve. */
  | { kind: 'unsupported' }
  /** No leading system controls are shown (macOS native fullscreen hides the traffic lights). */
  | { kind: 'hidden' }
  /** Leading system controls end `width` CSS px from the window's left edge. */
  | { kind: 'leading'; width: number; height: number }

/**
 * The geometry the overlay reports, or `null` when the reading is not usable
 * yet (the area does not reach the right edge — a transient during a native
 * resize); the caller keeps its previous value then.
 */
export function macControlsGeometryOf(
  overlay: WindowControlsOverlayLike,
  innerWidth: number,
): MacControlsGeometry | null {
  if (!overlay.visible) return { kind: 'hidden' }
  const { x, width, height } = overlay.getTitlebarAreaRect()
  if (!(height > 0) || Math.abs(x + width - innerWidth) > 1) return null
  const leading = innerWidth - width
  if (!(leading > 0)) return { kind: 'hidden' }
  return { kind: 'leading', width: leading, height }
}

function overlayOf(): WindowControlsOverlayLike | undefined {
  return (navigator as Navigator & { windowControlsOverlay?: WindowControlsOverlayLike }).windowControlsOverlay
}

/**
 * The live geometry of the macOS window controls. `enabled` must be the
 * "macOS desktop" decision: when false nothing is read and the result stays
 * `unsupported`.
 */
export function useMacWindowControls(enabled: boolean): MacControlsGeometry {
  const [geometry, setGeometry] = useState<MacControlsGeometry>(() => {
    if (!enabled) return { kind: 'unsupported' }
    const overlay = overlayOf()
    if (overlay === undefined) return { kind: 'unsupported' }
    // A first reading on a resize transient is NOT "no traffic lights"
    // (specs/web R122 ①, 2026-12-22): that painted the avatar under the
    // lights until a usable reading came — and none comes while the
    // transient persists. With nothing usable yet the lights are assumed
    // present: the `unsupported` fallback keeps the CSS env() reserve.
    return macControlsGeometryOf(overlay, window.innerWidth) ?? { kind: 'unsupported' }
  })

  useLayoutEffect(() => {
    if (!enabled) return
    const overlay = overlayOf()
    if (overlay === undefined) return
    const update = (): void => {
      // A null reading is a resize transient: keep the last usable value.
      const next = macControlsGeometryOf(overlay, window.innerWidth)
      if (next !== null) setGeometry(next)
    }
    update()
    overlay.addEventListener('geometrychange', update)
    window.addEventListener('resize', update)
    return () => {
      overlay.removeEventListener('geometrychange', update)
      window.removeEventListener('resize', update)
    }
  }, [enabled])

  return geometry
}
