import { positionOf } from '../protocol.js'
import type { Ecc, PlayMode } from '../types.js'
import { MODE_STRIDE } from '../types.js'

/** Send-side parameters (specs/qrsync R3, R12; digest §2.6/§2.8): the ECC caps,
 *  the slider ranges, the ready card's ETA and the playback pass length. */

export const FPS_MIN = 1
export const FPS_MAX = 30
export const FPS_DEFAULT = 8

export const CHUNK_DEFAULT = 600

/** Per-ECC chunk-size caps, derived from the QR V40 byte capacities (~50 chars of header allowance). */
export const ECC_CHUNK_CAP: Record<Ecc, number> = { L: 2300, M: 1800, Q: 1250, H: 950 }

export const ECC_LEVELS: readonly Ecc[] = ['L', 'M', 'Q', 'H']

/** Clamps a slider value into the protocol window, then into the ECC's cap (R3). */
export function clampChunk(chunkSize: number, ecc: Ecc): number {
  const withinWindow = Math.min(2300, Math.max(300, Math.round(chunkSize)))
  return Math.min(withinWindow, ECC_CHUNK_CAP[ecc])
}

export function clampFps(fps: number): number {
  if (!Number.isFinite(fps)) return FPS_DEFAULT
  return Math.min(FPS_MAX, Math.max(FPS_MIN, Math.round(fps)))
}

/**
 * The ready card's ETA (R12): `ceil(deflateSize / (chunkSize·fps·倍率) × 1.05)`
 * seconds — the 5% covers the M frames' protocol overhead.
 */
export function estimateSeconds(deflateSize: number, chunkSize: number, fps: number, mode: PlayMode): number {
  const throughput = chunkSize * clampFps(fps) * MODE_STRIDE[mode]
  if (throughput <= 0) return 0
  return Math.ceil((deflateSize / throughput) * 1.05)
}

/**
 * The playback script's length (digest §2.8): all systematic blocks + a 10%
 * fountain margin + 50 blocks, and the position count that covers them —
 * `positionOf(endBlock) + 101` so a mid-join receiver gets a full M cycle
 * beyond the pass. Loop mode ignores the stop point entirely.
 */
export function passEndOf(totalChunks: number): { endBlock: number; totalFrames: number } {
  const endBlock = totalChunks + Math.ceil(totalChunks / 10) + 50
  return { endBlock, totalFrames: positionOf(endBlock) + 101 }
}

/** D positions rendered so far at playback position `pos` (digest §6 status line). */
export function blocksPlayedAt(position: number): number {
  return position - Math.floor(position / 101)
}

export { MODE_STRIDE }
