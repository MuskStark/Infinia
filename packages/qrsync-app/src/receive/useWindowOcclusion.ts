import { useCallback, useEffect, useRef, useState } from 'react'
import type { BridgeClient } from '../bridge/client.js'

/** Hidden-window bookkeeping for the receive loop (specs/qrsync R14, E16g,
 *  revision 2026-12-22). The host's capture answer carries `occluded` — the
 *  main window sits over the selected region — and the interface offers
 *  「隐藏窗口，继续采集」. The hide happens exactly once per user click and is
 *  remembered (hiddenRef): the window is restored through `hideForCapture(false)`
 *  only when THIS App hid it — never by an occluded frame. A failed restore is
 *  swallowed: it must never block the interface. */

export interface WindowOcclusion {
  /** True while the latest answered frame says the window covers the region. */
  readonly occluded: boolean
  /** Feeds one answered frame's `occluded` flag; the alert follows it. */
  noteFrame(occluded: boolean): void
  /** 「隐藏窗口，继续采集」: one hide per click, remembered for the restore. */
  hideForCapture(): void
  /** Restores the window only when this App hid it; also clears the alert. */
  restore(): void
}

export function useWindowOcclusion(bridge: BridgeClient): WindowOcclusion {
  const [occluded, setOccluded] = useState(false)
  const hiddenRef = useRef(false)

  const restore = useCallback((): void => {
    setOccluded(false)
    if (!hiddenRef.current) return
    hiddenRef.current = false
    try {
      void Promise.resolve(bridge.hideForCapture(false)).catch(() => {})
    } catch {
      // A failed restore must never block the interface (R14).
    }
  }, [bridge])

  const hideForCapture = useCallback((): void => {
    // One hide per user click: repeated occluded frames (or repeated clicks
    // while still hidden) must not re-hide.
    if (hiddenRef.current) return
    hiddenRef.current = true
    try {
      void Promise.resolve(bridge.hideForCapture(true)).catch(() => {})
    } catch {
      // A refused hide stays silent; frames keep answering occluded and the
      // alert keeps offering the button.
    }
  }, [bridge])

  const noteFrame = useCallback((frameOccluded: boolean): void => {
    // Same-value updates bail out of the render — one setState per tick at most.
    setOccluded(frameOccluded)
  }, [])

  // The panel closing mid-capture must leave the window visible again.
  useEffect(() => () => restore(), [restore])

  return { occluded, noteFrame, hideForCapture, restore }
}
