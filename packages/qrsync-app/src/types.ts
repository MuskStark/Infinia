/** Shared App types (specs/qrsync R3/R12): locales, ECC levels, playback modes. */

export type Locale = 'zh' | 'en'

export type Ecc = 'L' | 'M' | 'Q' | 'H'

/** R12: 单码 / 网格 2×2 / RGB 三通道（实验性）. */
export type PlayMode = 'single' | 'grid' | 'color'

/** How many frames one playback tick carries, and the throughput multiplier. */
export const MODE_STRIDE: Record<PlayMode, number> = { single: 1, grid: 4, color: 3 }

/** A prepared send session as the ready card shows it (R12). */
export interface PreparedView {
  readonly transferId: string
  readonly fileName: string
  readonly rawSize: number
  readonly deflateSize: number
  readonly totalChunks: number
  readonly chunkSize: number
  readonly sha256: string
}

/** One history row (specs/qrsync R10). */
export interface HistoryItem {
  readonly id: string
  readonly direction: 'send' | 'receive'
  readonly fileName: string
  readonly size: number
  readonly chunks: number
  readonly sha256: string
  readonly source?: 'screen' | 'images' | undefined
  readonly durationMs?: number | undefined
  readonly createdAt: string
}

/** The `infinia/capture-frame` answer, mirrored from the host bridge (R11,
 *  revision 2026-12-22): `jpeg` is a data URL or the raw JPEG bytes — the App
 *  must accept both shapes. When a region was sent the host has already
 *  cropped, so the frame decodes whole. */
export interface CaptureFrame {
  readonly jpeg: string | Uint8Array
  readonly width: number
  readonly height: number
  /** R14: true when the main window's rectangle intersects the selected
   *  region (or the whole screen); a missing flag in the answer is false. */
  readonly occluded: boolean
}

/** The screen-capture region, normalized 0..1 against the preview (R14). */
export interface Region {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}
