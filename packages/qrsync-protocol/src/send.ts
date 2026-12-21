/**
 * The send pipeline (specs/qrsync 线协议 成块 / 播放位置): deflate once, cut
 * into fixed `chunkSize` chunks with a zero-padded tail, hash the raw bytes,
 * then render any unbounded playback position on demand — M frames every 101
 * positions, freshly encoded fountain blocks everywhere else. The session id
 * arrives as an argument: this package stays pure computation and never
 * reaches for a random source itself.
 */

import { zlibSync } from 'fflate'

import { base91Encode } from './base91.js'
import { bytesToBase64, utf8Encode } from './bytes.js'
import { encodeDataFrame, encodeMetaFrame } from './codec.js'
import { crc32Hex } from './crc32.js'
import { encodeBlock, blockIndexOf } from './sampler.js'
import { sha256Hex } from './sha256.js'

export const MIN_CHUNK_SIZE = 300
export const MAX_CHUNK_SIZE = 2300
export const FILE_NAME_B64_MAX = 704

/** One prepared send session: everything `frameAt` needs, nothing else. */
export interface Prepared {
  /** Caller-chosen session id (12 lowercase hex). */
  readonly sid: string
  readonly fileName: string
  readonly rawSize: number
  readonly deflateSize: number
  readonly totalChunks: number
  readonly chunkSize: number
  /** Lowercase-hex SHA-256 of the raw bytes. */
  readonly sha256: string
  /** The fixed-length chunk bytes, last one zero-padded. */
  readonly chunks: Uint8Array[]
}

/** Clamp a requested chunk size into the protocol's [300, 2300] window. */
export function clampChunkSize(chunkSize: number): number {
  if (!Number.isFinite(chunkSize)) return MIN_CHUNK_SIZE
  return Math.min(MAX_CHUNK_SIZE, Math.max(MIN_CHUNK_SIZE, Math.floor(chunkSize)))
}

/**
 * Compress, chunk and hash `raw` for transmission under `sid`. `fileName` is
 * carried in every M frame as standard base64 of its UTF-8 bytes. Throws a
 * `RangeError` on an empty payload, a blank file name, or a `fileName` whose
 * base64 exceeds the 704-character frame budget.
 */
export function preparePayload(raw: Uint8Array, fileName: string, chunkSize: number, sid: string): Prepared {
  if (raw.length === 0) throw new RangeError('empty payload')
  if (fileName.length === 0) throw new RangeError('blank fileName')
  const fileNameB64 = bytesToBase64(utf8Encode(fileName))
  if (fileNameB64.length > FILE_NAME_B64_MAX) throw new RangeError('fileName base64 exceeds the 704-character budget')
  const deflated = zlibSync(raw)
  const size = clampChunkSize(chunkSize)
  const totalChunks = Math.ceil(deflated.length / size)
  if (totalChunks < 1) throw new RangeError('deflated stream produced no chunks')
  const chunks: Uint8Array[] = []
  for (let index = 0; index < totalChunks; index += 1) {
    const chunk = new Uint8Array(size)
    const offset = index * size
    for (let i = 0; i < size && offset + i < deflated.length; i += 1) chunk[i] = deflated[offset + i] ?? 0
    chunks.push(chunk)
  }
  return {
    sid,
    fileName,
    rawSize: raw.length,
    deflateSize: deflated.length,
    totalChunks,
    chunkSize: size,
    sha256: sha256Hex(raw),
    chunks,
  }
}

/** The frame text at playback `position` (0-based, unbounded). */
export function frameAt(prepared: Prepared, position: number): string {
  if (!Number.isSafeInteger(position) || position < 0) throw new RangeError('position must be ≥ 0')
  if (position % 101 === 0) {
    return encodeMetaFrame({
      sid: prepared.sid,
      enc: 'none',
      rawSize: prepared.rawSize,
      deflateSize: prepared.deflateSize,
      totalChunks: prepared.totalChunks,
      chunkSize: prepared.chunkSize,
      sha256: prepared.sha256,
      fileNameB64: bytesToBase64(utf8Encode(prepared.fileName)),
    })
  }
  const blockIndex = blockIndexOf(position)
  if (blockIndex === null) throw new RangeError('position must be ≥ 0')
  const bytes = encodeBlock(blockIndex, prepared.chunks, prepared.chunkSize)
  return encodeDataFrame({
    sid: prepared.sid,
    blockIndex,
    totalChunks: prepared.totalChunks,
    crc32: crc32Hex(bytes),
    payload: base91Encode(bytes),
  })
}
