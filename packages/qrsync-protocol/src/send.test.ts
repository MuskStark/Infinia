import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import { parseFrame } from './codec.js'
import { blockIndexOf } from './sampler.js'
import { clampChunkSize, frameAt, preparePayload } from './send.js'
import { base64ToBytes, utf8Decode, utf8Encode } from './bytes.js'

/**
 * The send pipeline (specs/qrsync 线协议 成块, example E1 and the digest's
 * prepare edges): deflate-chunk-hash, frame rendering at any position, and
 * the [300, 2300] chunk clamp.
 */

const utf8 = (text: string) => utf8Encode(text)

describe('preparePayload (E1)', () => {
  it('prepares "hello, air-gapped world" at chunkSize 600 as a single chunk', () => {
    const raw = utf8('hello, air-gapped world')
    const prepared = preparePayload(raw, 'note.txt', 600, '0a1b2c3d4e5f')
    expect(prepared.totalChunks).toBe(1)
    expect(prepared.rawSize).toBe(raw.length)
    expect(prepared.sha256).toBe(createHash('sha256').update(raw).digest('hex'))
    expect(prepared.chunkSize).toBe(600)
    expect(prepared.chunks.length).toBe(1)
    expect(prepared.chunks[0]?.length).toBe(600)
  })

  it('carries the file name in the M frame at position 0 and block 0 at position 1', () => {
    const prepared = preparePayload(utf8('hello, air-gapped world'), 'notes/便签.txt', 600, '0a1b2c3d4e5f')
    const meta = parseFrame(frameAt(prepared, 0))
    expect(meta?.type).toBe('meta')
    if (meta?.type === 'meta') {
      expect(meta.sha256).toBe(prepared.sha256)
      expect(meta.totalChunks).toBe(1)
      expect(utf8Decode(base64ToBytes(meta.fileNameB64) ?? new Uint8Array(0))).toBe('notes/便签.txt')
    }
    const data = parseFrame(frameAt(prepared, 1))
    expect(data?.type).toBe('data')
    if (data?.type === 'data') {
      expect(data.sid).toBe('0a1b2c3d4e5f')
      expect(data.blockIndex).toBe(0)
      expect(data.totalChunks).toBe(1)
    }
  })

  it('multi-chunks a larger payload and pads the last chunk to the fixed size', () => {
    const raw = new Uint8Array(1001).map((_, index) => (index * 7 + 3) % 256)
    const prepared = preparePayload(raw, 'bin.dat', 300, 'fedcba987654')
    expect(prepared.chunks.every((chunk) => chunk.length === prepared.chunkSize)).toBe(true)
    // Concatenate, truncate to deflateSize, inflate-equivalent check via the
    // assembler is covered there; here: the chunks carry ≥ rawSize bytes of
    // deflated stream and the sizes are consistent.
    const deflated = new Uint8Array(prepared.chunks.length * prepared.chunkSize)
    prepared.chunks.forEach((chunk, index) => deflated.set(chunk, index * prepared.chunkSize))
    expect(deflated.length).toBeGreaterThanOrEqual(prepared.deflateSize)
    expect(Math.ceil(prepared.deflateSize / prepared.chunkSize)).toBe(prepared.totalChunks)
  })

  it('clamps chunk sizes into [300, 2300]', () => {
    expect(clampChunkSize(100)).toBe(300)
    expect(clampChunkSize(9999)).toBe(2300)
    expect(clampChunkSize(600)).toBe(600)
    expect(clampChunkSize(NaN)).toBe(300)
  })

  it('rejects empty payloads and blank file names', () => {
    expect(() => preparePayload(new Uint8Array(0), 'a.txt', 600, '0a1b2c3d4e5f')).toThrow(RangeError)
    expect(() => preparePayload(utf8('data'), '', 600, '0a1b2c3d4e5f')).toThrow(RangeError)
  })

  it('renders 500 consecutive positions that all parse and carry the sid', () => {
    const raw = new Uint8Array(40000).map((_, index) => (index * 13 + 1) % 256)
    const prepared = preparePayload(raw, 'bulk.bin', 600, '0a1b2c3d4e5f')
    for (let position = 0; position < 500; position += 1) {
      const frame = parseFrame(frameAt(prepared, position))
      expect(frame).not.toBeNull()
      const sid = frame?.type === 'meta' ? frame.sid : frame?.type === 'data' ? frame.sid : ''
      expect(sid).toBe('0a1b2c3d4e5f')
    }
  })

  it('renders far positions on demand (unbounded script)', () => {
    const prepared = preparePayload(utf8('x'.repeat(600)), 'x.bin', 600, '0a1b2c3d4e5f')
    const far = parseFrame(frameAt(prepared, 10100))
    expect(far?.type).toBe('meta') // 10100 % 101 === 0
    const distant = parseFrame(frameAt(prepared, 100_000))
    expect(distant?.type).toBe('data')
    if (distant?.type === 'data') expect(blockIndexOf(100_000)).toBe(distant.blockIndex)
    expect(() => frameAt(prepared, -1)).toThrow(RangeError)
  })
})
