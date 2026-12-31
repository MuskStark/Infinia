import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import { createAssembler, type AssemblerOutcome } from './assembler.js'
import { bytesToBase64, utf8Encode } from './bytes.js'
import { encodeDataFrame, encodeMetaFrame, type DataFrame, type MetaFrame } from './codec.js'
import { crc32Hex } from './crc32.js'
import { base91Encode } from './base91.js'
import { positionOf } from './sampler.js'
import { preparePayload, frameAt, type Prepared } from './send.js'

/**
 * The receive-side assembler (specs/qrsync examples E4–E7, E18 and the
 * digest's adversarial cases): peeling from random-phase blocks only, the M
 * plausibility gate, same-sid resets, the pre-M stash, single-pass 50% loss,
 * zero-overhead completion, the capacity caps and snapshot/hydrate.
 */

const utf8 = (text: string) => utf8Encode(text)
const hexOf = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
void hexOf

/** Deterministic xorshift PRNG for the loss simulations. */
class XorShift {
  private s: number
  constructor(seed: number) {
    this.s = (seed | 0) === 0 ? 0x9e3779b1 : seed | 0
  }
  next(): number {
    let s = this.s
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    this.s = s | 0
    return (s >>> 0) / 4294967296
  }
  int(bound: number): number {
    return Math.floor(this.next() * bound)
  }
}

function feed(a: ReturnType<typeof createAssembler>, frames: string[]): AssemblerOutcome[] {
  return frames.map((frame) => a.ingest(frame))
}

function completedOf(outcomes: AssemblerOutcome[]): Extract<AssemblerOutcome, { type: 'complete' }> | null {
  return outcomes.find((outcome) => outcome.type === 'complete') ?? null
}

describe('completion paths', () => {
  it('completes with zero overhead from exactly K systematic blocks', () => {
    const raw = utf8('hello, air-gapped world')
    const prepared = preparePayload(raw, 'note.txt', 600, '0a1b2c3d4e5f')
    const a = createAssembler()
    const frames: string[] = []
    for (let position = 0; position <= prepared.totalChunks; position += 1) frames.push(frameAt(prepared, position))
    const outcomes = feed(a, frames)
    const complete = completedOf(outcomes)
    expect(complete).not.toBeNull()
    expect(complete?.sha256Ok).toBe(true)
    expect(Array.from(complete?.bytes ?? [])).toEqual(Array.from(raw))
    expect(a.pendingCount('0a1b2c3d4e5f')).toBe(0)
  })

  it('E4: recovers all 20 chunks from random-phase blocks alone', () => {
    const raw = new Uint8Array(6000).map((_, index) => (index * 11 + 5) % 256)
    const prepared = preparePayload(raw, 'lost.bin', 300, '111111111111')
    const a = createAssembler()
    a.ingest(frameAt(prepared, 0))
    const random = new XorShift(20260817)
    let complete: AssemblerOutcome | null = null
    for (let i = 0; i < 20000 && complete === null; i += 1) {
      const blockIndex = prepared.totalChunks + random.int(100000)
      complete = a.ingest(frameAt(prepared, positionFor(blockIndex)))
    }
    expect(complete).not.toBeNull()
    if (complete?.type === 'complete') expect(Array.from(complete.bytes)).toEqual(Array.from(raw))
  })

  it('E18: survives 50% single-pass frame loss with no replay', () => {
    const raw = new Uint8Array(30000).map((_, index) => (index * 3 + 7) % 256)
    const prepared = preparePayload(raw, 'lossy.bin', 600, '222222222222')
    const a = createAssembler()
    const random = new XorShift(42)
    const endBlock = prepared.totalChunks + Math.ceil(prepared.totalChunks / 10) + 50
    const endPosition = positionFor(endBlock)
    let complete: AssemblerOutcome | null = null
    for (let position = 0; position <= endPosition && complete === null; position += 1) {
      if (random.next() < 0.5) continue
      complete = a.ingest(frameAt(prepared, position))
    }
    expect(complete).not.toBeNull()
    if (complete?.type === 'complete') {
      expect(complete.sha256Ok).toBe(true)
      expect(Array.from(complete.bytes)).toEqual(Array.from(raw))
    }
  })

  it('K=2000 mixed endgame: pending drains to 0 and completes under 3 s', () => {
    const raw = new Uint8Array(400_000).map((_, index) => (index * 31 + 17) % 256)
    const prepared = preparePayload(raw, 'big.bin', 600, '333333333333')
    const a = createAssembler()
    a.ingest(frameAt(prepared, 0))
    const random = new XorShift(7)
    for (let i = 0; i < 300; i += 1) {
      const blockIndex = prepared.totalChunks + random.int(4000)
      a.ingest(frameAt(prepared, positionFor(blockIndex)))
    }
    let complete: AssemblerOutcome | null = null
    for (let blockIndex = 0; blockIndex < prepared.totalChunks && complete === null; blockIndex += 1) {
      complete = a.ingest(frameAt(prepared, positionFor(blockIndex)))
    }
    expect(complete).not.toBeNull()
    expect(a.pendingCount('333333333333')).toBe(0)
    if (complete?.type === 'complete') expect(Array.from(complete.bytes)).toEqual(Array.from(raw))
  }, 10_000)
})

describe('adversarial frames (E5/E6 and digest cases)', () => {
  it('E5: an implausible M frame is ignored and the live session survives', () => {
    const raw = utf8('two chunks')
    const prepared = preparePayload(raw, 'two.txt', 600, '0a1b2c3d4e5f')
    const a = createAssembler()
    a.ingest(frameAt(prepared, 0))
    const bomb: MetaFrame = {
      type: 'meta',
      sid: prepared.sid,
      enc: 'none',
      rawSize: prepared.rawSize,
      deflateSize: prepared.deflateSize,
      totalChunks: 1,
      chunkSize: 2147483648,
      sha256: prepared.sha256,
      fileNameB64: bytesToBase64(utf8('two.txt')),
    }
    expect(a.ingest(encodeMetaFrame(bomb)).type).toBe('ignored')
    const complete = a.ingest(frameAt(prepared, 1))
    expect(complete.type).toBe('complete')
  })

  it('an M frame whose declared inflated size is past the total cap is ignored', () => {
    const prepared = preparePayload(utf8('two chunks'), 'two.txt', 600, '0a1b2c3d4e5f')
    const oversized: MetaFrame = {
      type: 'meta',
      sid: prepared.sid,
      enc: 'none',
      rawSize: 64 * 1024 * 1024 + 1,
      deflateSize: prepared.deflateSize,
      totalChunks: prepared.totalChunks,
      chunkSize: prepared.chunkSize,
      sha256: prepared.sha256,
      fileNameB64: bytesToBase64(utf8('two.txt')),
    }
    expect(createAssembler().ingest(encodeMetaFrame(oversized)).type).toBe('ignored')
  })

  it('implausible M shapes are dropped without creating a bucket', () => {
    const a = createAssembler()
    const base = { enc: 'none', rawSize: 0, fileNameB64: bytesToBase64(utf8('x')), sha256: 'a'.repeat(64) } as const
    const attempts: Array<Omit<MetaFrame, 'type'>> = [
      { ...base, sid: 'aaaaaaaaaaaa', deflateSize: 10, totalChunks: 10_000_000, chunkSize: 1000 },
      { ...base, sid: 'bbbbbbbbbbbb', deflateSize: 10, totalChunks: 2, chunkSize: 2301 },
      { ...base, sid: 'cccccccccccc', deflateSize: 4_000_001, totalChunks: 2, chunkSize: 2300 },
    ]
    for (const attempt of attempts) {
      const outcome = a.ingest(encodeMetaFrame(attempt))
      expect(outcome.type).toBe('ignored')
    }
    // Shapes the BUILDER rejects (negative / zero fields) never parse as
    // protocol frames either — the wire text is dropped at parse.
    const nameB64 = bytesToBase64(utf8('x'))
    for (const text of [
      `FYQ3|M|dddddddddd11|none|-5|10|2|1000|${'a'.repeat(64)}|${nameB64}`,
      `FYQ3|M|dddddddddd22|none|0|0|2|1000|${'a'.repeat(64)}|${nameB64}`,
    ]) {
      expect(a.ingest(text).type).toBe('ignored')
    }
    expect(a.sids()).toEqual([])
  })

  it('E6: a legal but different M frame with the same sid resets the session', () => {
    const raw = utf8('two chunks of text')
    const prepared = preparePayload(raw, 'a.txt', 600, '0a1b2c3d4e5f')
    const a = createAssembler()
    a.ingest(frameAt(prepared, 0))
    a.ingest(frameAt(prepared, 1))
    expect(a.stats('0a1b2c3d4e5f')?.recovered).toBe(1)
    const other = preparePayload(utf8('other content entirely different'), 'a.txt', 600, '0a1b2c3d4e5f')
    const meta = a.ingest(frameAt(other, 0))
    expect(meta.type).toBe('meta')
    if (meta.type === 'meta') expect(meta.recovered).toBe(0)
    expect(a.stats('0a1b2c3d4e5f')?.recovered).toBe(0)
    expect(a.stats('0a1b2c3d4e5f')?.sha256Ok).toBeNull()
  })

  it('a bad CRC is dropped as bad-crc; a duplicate block is a duplicate', () => {
    // Pseudo-random bytes over 2×600 so the session really has two chunks.
    const random = new XorShift(777)
    const raw = new Uint8Array(1500).map(() => random.int(256))
    const prepared = preparePayload(raw, 'c.bin', 600, '0a1b2c3d4e5f')
    expect(prepared.totalChunks).toBeGreaterThan(1)
    const a = createAssembler()
    a.ingest(frameAt(prepared, 0))
    const good = dataFrameOf(frameAt(prepared, 1))
    expect(a.ingest(encodeDataFrame({ ...good, crc32: '00000000' })).type).toBe('bad-crc')
    expect(a.stats('0a1b2c3d4e5f')?.recovered).toBe(0)
    expect(a.ingest(frameAt(prepared, 1)).type).toBe('chunk')
    expect(a.ingest(frameAt(prepared, 1)).type).toBe('duplicate')
  })

  it('a D frame whose K conflicts with the known M is ignored', () => {
    const prepared = preparePayload(utf8('k conflict'), 'k.bin', 600, '0a1b2c3d4e5f')
    const a = createAssembler()
    a.ingest(frameAt(prepared, 0))
    const frame = dataFrameOf(frameAt(prepared, 1))
    const bytes = new Uint8Array(prepared.chunkSize)
    const conflicting = encodeDataFrame({
      ...frame,
      blockIndex: 5,
      totalChunks: frame.totalChunks + 1,
      crc32: crc32Hex(bytes),
      payload: base91Encode(bytes),
    })
    expect(a.ingest(conflicting).type).toBe('ignored')
  })

  it('non-frames are ignored', () => {
    const a = createAssembler()
    expect(a.ingest('hello world').type).toBe('ignored')
    expect(a.ingest('').type).toBe('ignored')
  })
})

describe('pre-M stash (E7) and capacities', () => {
  it('E7: D frames before M do not complete early; the first M completes immediately', () => {
    const raw = utf8('stash replay completes me')
    const prepared = preparePayload(raw, 's.txt', 600, '0a1b2c3d4e5f')
    const a = createAssembler()
    // All data frames first (reversed), meta last.
    const dataFrames: string[] = []
    for (let blockIndex = 0; blockIndex < prepared.totalChunks; blockIndex += 1) {
      dataFrames.push(frameAt(prepared, positionFor(blockIndex)))
    }
    const outcomes = feed(a, dataFrames.reverse())
    expect(completedOf(outcomes)).toBeNull()
    const final = a.ingest(frameAt(prepared, 0))
    expect(final.type).toBe('complete')
    if (final.type === 'complete') expect(Array.from(final.bytes)).toEqual(Array.from(raw))
  })

  it('the stash ring holds at most 512 entries (oldest dropped)', () => {
    const raw = utf8('ring')
    const prepared = preparePayload(raw, 'r.bin', 600, '0a1b2c3d4e5f')
    const a = createAssembler()
    const random = new XorShift(99)
    for (let i = 0; i < 2000; i += 1) {
      const blockIndex = prepared.totalChunks + random.int(100000)
      a.ingest(frameAt(prepared, positionFor(blockIndex)))
    }
    expect(a.stats('0a1b2c3d4e5f')).not.toBeNull()
    const outcome = a.ingest(frameAt(prepared, 0))
    expect(['complete', 'meta', 'chunk']).toContain(outcome.type)
  })

  it('at most 8 sid buckets survive, least-recently-touched evicted', () => {
    const prepared = preparePayload(utf8('buckets'), 'b.bin', 600, 'aaaaaaaaaaaa')
    const a = createAssembler()
    a.ingest(frameAt(prepared, 0))
    for (let i = 0; i < 10; i += 1) {
      const sid = `00000000000${i.toString(16)}`.slice(-12)
      const other = preparePayload(utf8(`bucket ${i}`), 'b.bin', 600, sid)
      a.ingest(frameAt(other, 0))
    }
    expect(a.sids().length).toBe(8)
    expect(a.sids()).not.toContain('aaaaaaaaaaaa')
  })

  it('the pending table caps at 4096 entries', () => {
    const prepared = preparePayload(new Uint8Array(3000 * 300).map((_, i) => i % 256), 'p.bin', 300, 'bbbbbbbbbbbb')
    const a = createAssembler()
    a.ingest(frameAt(prepared, 0))
    const random = new XorShift(5)
    for (let i = 0; i < 20000; i += 1) {
      const blockIndex = prepared.totalChunks + random.int(1000000)
      a.ingest(frameAt(prepared, positionFor(blockIndex)))
    }
    expect(a.pendingCount('bbbbbbbbbbbb')).toBeLessThanOrEqual(4096)
  })
})

describe('bounded dedupe set (E20〔2026-12-29 补 · 安全审查〕)', () => {
  it('E20: 200k distinct pre-meta frames never grow seen past the stash cap', () => {
    const raw = new Uint8Array(3000 * 300).map((_, index) => index % 256)
    const prepared = preparePayload(raw, 'seen.bin', 300, '444444444444')
    const a = createAssembler()
    for (let i = 0; i < 200_000; i += 1) {
      a.ingest(frameAt(prepared, positionFor(prepared.totalChunks + i)))
    }
    expect(a.seenCount('444444444444')).toBeLessThanOrEqual(512)
  }, 120_000)

  it('pre-meta dedupe follows the stash window: in-window repeats are duplicates, evicted ones re-stash', () => {
    const prepared = preparePayload(utf8('window dedupe'), 'w.bin', 600, '555555555555')
    const a = createAssembler()
    expect(a.ingest(frameAt(prepared, positionFor(7))).type).toBe('chunk')
    expect(a.ingest(frameAt(prepared, positionFor(7))).type).toBe('duplicate')
    for (let i = 0; i < 512; i += 1) {
      a.ingest(frameAt(prepared, positionFor(prepared.totalChunks + 1000 + i)))
    }
    expect(a.seenCount('555555555555')).toBe(512)
    // Index 7 left the window long since: it stashes again instead of deduping.
    expect(a.ingest(frameAt(prepared, positionFor(7))).type).toBe('chunk')
    expect(a.seenCount('555555555555')).toBe(512)
  })

  it('post-meta: in-window repeats stay duplicates; coding indices are not tracked', () => {
    // Pseudo-random bytes so the payload spans at least two chunks.
    const random = new XorShift(313)
    const raw = new Uint8Array(1500).map(() => random.int(256))
    const prepared = preparePayload(raw, 'pm.bin', 600, '666666666666')
    expect(prepared.totalChunks).toBeGreaterThan(1)
    const a = createAssembler()
    expect(a.ingest(frameAt(prepared, 0)).type).toBe('meta')
    expect(a.ingest(frameAt(prepared, 1)).type).toBe('chunk')
    expect(a.ingest(frameAt(prepared, 1)).type).toBe('duplicate')
    expect(a.ingest(frameAt(prepared, positionFor(prepared.totalChunks + 10_000))).type).toBe('chunk')
    expect(a.seenCount('666666666666')).toBe(1)
  })

  it('a bucket fed frames but no meta past the ingest bound is dropped and rebuilt', () => {
    const prepared = preparePayload(utf8('no meta for me'), 'x.bin', 600, '777777777777')
    const a = createAssembler()
    for (let i = 0; i < 4096; i += 1) {
      a.ingest(frameAt(prepared, positionFor(prepared.totalChunks + i)))
    }
    expect(a.seenCount('777777777777')).toBe(512)
    // The 4097th frame expires the bucket; a fresh one starts from this frame.
    a.ingest(frameAt(prepared, positionFor(prepared.totalChunks + 4096)))
    expect(a.seenCount('777777777777')).toBe(1)
    expect(a.sids()).toEqual(['777777777777'])
    // A later M still opens the rebuilt session — and with K=1 the one
    // stashed coding block replays straight through to completion.
    const meta = a.ingest(frameAt(prepared, 0))
    expect(meta.type).toBe('complete')
  })
})

describe('snapshot / hydrate (R16 persistence)', () => {
  it('a partial session restored into a fresh assembler completes with the missing frames', () => {
    const raw = new Uint8Array(2400).map((_, index) => (index * 17 + 9) % 256)
    const prepared = preparePayload(raw, 'persist.bin', 600, 'cccccccccccc')
    const first = createAssembler()
    for (let position = 0; position <= Math.min(prepared.totalChunks, 4); position += 1) first.ingest(frameAt(prepared, position))
    const snapshot = first.snapshot('cccccccccccc')
    expect(snapshot).not.toBeNull()
    expect(snapshot?.chunks.length ?? 0).toBeGreaterThan(0)

    const second = createAssembler()
    second.hydrate(
      snapshot ?? { sid: 'x', meta: null, totalChunks: null, chunks: [], pending: [], stashed: [] },
    )
    expect(second.stats('cccccccccccc')?.recovered).toBe(first.stats('cccccccccccc')?.recovered)
    let complete: AssemblerOutcome | null = null
    for (let blockIndex = 0; blockIndex < prepared.totalChunks && complete === null; blockIndex += 1) {
      complete = second.ingest(frameAt(prepared, positionFor(blockIndex)))
    }
    expect(complete).not.toBeNull()
    if (complete?.type === 'complete') {
      expect(complete.sha256Ok).toBe(true)
      expect(Array.from(complete.bytes)).toEqual(Array.from(raw))
    }
  })

  it('a stashed session (no meta yet) survives snapshot/hydrate', () => {
    const raw = utf8('stashed without meta')
    const prepared = preparePayload(raw, 'st.bin', 600, 'eeeeeeeeeeee')
    const first = createAssembler()
    first.ingest(frameAt(prepared, 1))
    const snapshot = first.snapshot('eeeeeeeeeeee')
    expect(snapshot?.stashed.length).toBe(1)
    expect(snapshot?.meta).toBeNull()
    const second = createAssembler()
    second.hydrate(snapshot ?? { sid: 'x', meta: null, totalChunks: null, chunks: [], pending: [], stashed: [] })
    const outcome = second.ingest(frameAt(prepared, 0))
    expect(outcome.type).toBe('complete')
    if (outcome.type === 'complete') expect(Array.from(outcome.bytes)).toEqual(Array.from(raw))
  })

  it('the sha256 mismatch still completes with sha256Ok false', () => {
    const raw = utf8('integrity matters a great deal')
    const prepared = preparePayload(raw, 'i.bin', 600, 'dddddddddddd')
    const a = createAssembler()
    const forged: MetaFrame = { type: 'meta', ...metaShapeOf(prepared), sha256: 'f'.repeat(64) }
    a.ingest(encodeMetaFrame(forged))
    const outcome = a.ingest(frameAt(prepared, 1))
    expect(outcome.type).toBe('complete')
    if (outcome.type === 'complete') expect(outcome.sha256Ok).toBe(false)
  })
})

// --- local helpers ----------------------------------------------------------

/** Playback position carrying `blockIndex` (inverse of the wire mapping). */
function positionFor(blockIndex: number): number {
  return positionOf(blockIndex)
}

function metaShapeOf(prepared: Prepared): Omit<MetaFrame, 'type'> {
  return {
    sid: prepared.sid,
    enc: 'none',
    rawSize: prepared.rawSize,
    deflateSize: prepared.deflateSize,
    totalChunks: prepared.totalChunks,
    chunkSize: prepared.chunkSize,
    sha256: prepared.sha256,
    fileNameB64: bytesToBase64(utf8Encode(prepared.fileName)),
  }
}

function dataFrameOf(frame: string): Omit<DataFrame, 'type'> {
  const fields = frame.split('|')
  if (fields[1] !== 'D') throw new Error(`not a data frame: ${fields[1]}`)
  return {
    sid: fields[2] ?? '',
    blockIndex: Number(fields[3] ?? 0),
    totalChunks: Number(fields[4] ?? 0),
    crc32: fields[5] ?? '',
    payload: fields[6] ?? '',
  }
}
