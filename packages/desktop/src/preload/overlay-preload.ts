import { contextBridge, ipcRenderer } from 'electron'

// Second sandboxed preload entry — for the qrsync region-picker overlay only
// (specs/qrsync R11, 2026-12-22 revision, E16f). Self-contained, because the
// sandbox's `require` cannot load local modules: the one channel name it may
// send on is mirrored here from src/ipc-channels.ts and kept in sync by
// overlay-preload.test.ts. It exposes exactly two functions under
// `window.infiniaRegionPicker` — report the finished drag, or cancel — both
// one-way `ipcRenderer.send` on that single channel; `ipcRenderer` itself and
// any Node primitive never cross the bridge.

/** Mirrors `IPC_CHANNELS.regionSelected` (src/ipc-channels.ts) — sync asserted by test. */
export const REGION_SELECTED_CHANNEL = 'platform:regionSelected'

export interface OverlayDragReport {
  /** The letterboxed frame's on-screen box, in overlay page pixels. */
  frame: { x: number; y: number; width: number; height: number }
  /** The two drag corners, in any order — the main process normalizes. */
  start: { x: number; y: number }
  end: { x: number; y: number }
}

export interface RegionPickerOverlayBridge {
  /** Reports the finished drag; a too-small drag is cancelled by the main process. */
  report(drag: OverlayDragReport): void
  /** Cancels the picker (Esc); the main process answers null. */
  cancel(): void
}

const bridge: RegionPickerOverlayBridge = {
  report: (drag: OverlayDragReport) => {
    ipcRenderer.send(REGION_SELECTED_CHANNEL, drag)
  },
  cancel: () => {
    ipcRenderer.send(REGION_SELECTED_CHANNEL, null)
  },
}

contextBridge.exposeInMainWorld('infiniaRegionPicker', bridge)
