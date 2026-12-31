/**
 * The FYQ3 receive-side assembler (specs/qrsync 线协议 接收端 / M 帧合理性闸门 /
 * 完成条件): per-sid buckets (max 8, least-recently-touched evicted, the
 * focus sid exempt), the M-frame plausibility gate, the pre-M stash ring
 * (≤ 512, oldest dropped), the peeling decoder with a 4096-entry pending cap
 * (first come first kept), the ≤ 64-unknown Gaussian fallback, and the
 * completion path (concatenate, truncate to `deflateSize`, inflate, verify
 * SHA-256). The per-bucket dedupe set (`seen`) is bounded: it mirrors the
 * stash ring before the meta and holds in-window indices only after it, and
 * a bucket fed frames but no meta for too long is dropped
 * (specs/qrsync 接收端〔2026-12-29 补 · 安全审查〕). Snapshot/hydrate serve
 * the App's IndexedDB persistence (R16).
 */

import { unzlibSync } from 'fflate'

import { base91Decode } from './base91.js'
import { base64ToBytes, bytesToBase64, utf8Decode } from './bytes.js'
import { parseFrame, type DataFrame, type MetaFrame } from './codec.js'
import { crc32Hex } from './crc32.js'
import { solveGaussian, xorInto, type GaussianRow } from './gaussian.js'
import { sampleMembers } from './sampler.js'
import { sha256Hex } from './sha256.js'

const MAX_BUCKETS = 8
const STASH_CAP = 512
const PENDING_CAP = 4096
/**
 * 〔2026-12-29 补 · 安全审查〕A bucket that has taken this many frames while
 * still without an M frame is dropped and rebuilt: its stash ring long since
 * stopped holding the earliest entries, and the per-frame `touchedAt` bump
 * would otherwise keep it exempt from LRU eviction forever.
 */
const PRE_META_INGEST_LIMIT = 4096
const GAUSSIAN_UNKNOWN_LIMIT = 64
const GAUSSIAN_ROW_CAP = 256
const MAX_TOTAL_CHUNKS = 300000
const MAX_CHUNK_SIZE = 2300
const MAX_TOTAL_BYTES = 64 * 1024 * 1024

/** What one ingested frame did. */
export type AssemblerOutcome =
  | { type: 'meta'; sid: string; recovered: number; totalChunks: number; meta: MetaFrame }
  | { type: 'chunk'; sid: string; recovered: number; totalChunks: number | null }
  | { type: 'duplicate'; sid: string; recovered: number; totalChunks: number | null }
  | { type: 'bad-crc'; sid: string }
  | {
      type: 'ignored'
      reason: 'not-a-frame' | 'implausible-meta' | 'conflicting-total-chunks' | 'chunk-size-mismatch' | 'undecodable-payload'
    }
  | { type: 'complete'; sid: string; bytes: Uint8Array; sha256Ok: boolean; meta: MetaFrame }

/** Plain state of one sid for the App's IndexedDB records (R16). */
export interface AssemblerSnapshot {
  readonly sid: string
  readonly meta: Omit<MetaFrame, 'type'> | null
  readonly totalChunks: number | null
  readonly chunks: Array<{ index: number; dataB64: string }>
  readonly pending: Array<{ blockIndex: number; members: number[]; dataB64: string }>
  readonly stashed: Array<{ blockIndex: number; totalChunks: number; dataB64: string }>
}

/** Progress view of one sid (the App's progress bar / result card). */
export interface AssemblerStats {
  readonly recovered: number
  readonly totalChunks: number | null
  readonly fileName: string | null
  readonly completed: boolean
  readonly sha256Ok: boolean | null
}

interface PendingEntry {
  members: number[]
  unknown: number[]
  data: Uint8Array
}

interface StashEntry {
  blockIndex: number
  totalChunks: number
  data: Uint8Array
}

interface CompleteResult {
  bytes: Uint8Array
  sha256Ok: boolean
  meta: MetaFrame
}

interface Bucket {
  sid: string
  meta: MetaFrame | null
  chunks: Map<number, Uint8Array>
  pending: Map<number, PendingEntry>
  seen: Set<number>
  stash: StashEntry[]
  completed: CompleteResult | null
  touchedAt: number
  /** Frames ingested since bucket creation while still without a meta. */
  preMetaIngests: number
}

export interface QrsyncAssembler {
  ingest(frameText: string): AssemblerOutcome
  stats(sid: string): AssemblerStats | null
  sids(): string[]
  drop(sid: string): void
  pendingCount(sid: string): number
  /** 〔2026-12-29 补 · 安全审查〕Size of the bounded dedupe set (tests). */
  seenCount(sid: string): number
  snapshot(sid: string): AssemblerSnapshot | null
  hydrate(snapshot: AssemblerSnapshot): void
}

/** The UTF-8 file name a meta frame carries. */
export function fileNameOf(meta: MetaFrame): string {
  const bytes = base64ToBytes(meta.fileNameB64)
  return bytes === null ? '' : utf8Decode(bytes)
}

function plausibleMeta(meta: MetaFrame): boolean {
  return (
    meta.totalChunks >= 1 &&
    meta.totalChunks <= MAX_TOTAL_CHUNKS &&
    meta.chunkSize >= 1 &&
    meta.chunkSize <= MAX_CHUNK_SIZE &&
    meta.totalChunks * meta.chunkSize <= MAX_TOTAL_BYTES &&
    meta.deflateSize >= 1 &&
    meta.deflateSize <= meta.totalChunks * meta.chunkSize &&
    // The inflated size is allocated up front below, so it is bounded here:
    // a stream that inflates past what its M frame declares is refused.
    meta.rawSize >= 0 &&
    meta.rawSize <= MAX_TOTAL_BYTES
  )
}

function sameMetaShape(a: MetaFrame, b: MetaFrame): boolean {
  return (
    a.rawSize === b.rawSize &&
    a.deflateSize === b.deflateSize &&
    a.totalChunks === b.totalChunks &&
    a.chunkSize === b.chunkSize &&
    a.sha256 === b.sha256 &&
    a.fileNameB64 === b.fileNameB64
  )
}

/** The peeling decoder's reveal: store the chunk and cascade through pending. */
function reveal(bucket: Bucket, index: number, bytes: Uint8Array): void {
  if (bucket.chunks.has(index)) return
  bucket.chunks.set(index, bytes)
  const affected = [...bucket.pending.entries()].filter(([, entry]) => entry.unknown.includes(index))
  for (const [blockIndex, entry] of affected) {
    if (!bucket.pending.has(blockIndex)) continue
    bucket.pending.delete(blockIndex)
    entry.unknown = entry.unknown.filter((unknown) => unknown !== index)
    if (entry.unknown.length === 1) {
      const solved = xorKnown(bucket, entry.members, entry.data)
      if (solved !== null) reveal(bucket, entry.unknown[0] ?? 0, solved)
    }
    // Zero unknowns: a zombie — dropped immediately.
  }
}

/** `data` XOR every already-known member = the bytes of the single unknown member. */
function xorKnown(bucket: Bucket, members: number[], data: Uint8Array): Uint8Array | null {
  const out = Uint8Array.from(data)
  let unknown: number | null = null
  for (const member of members) {
    const known = bucket.chunks.get(member)
    if (known === undefined) unknown = member
    else xorInto(out, known)
  }
  return unknown === null ? null : out
}

function processBlock(bucket: Bucket, blockIndex: number, bytes: Uint8Array): void {
  const meta = bucket.meta
  if (meta === null) return
  if (blockIndex < meta.totalChunks) {
    reveal(bucket, blockIndex, bytes)
    return
  }
  const members = sampleMembers(blockIndex, meta.totalChunks)
  const unknown = members.filter((member) => !bucket.chunks.has(member))
  if (unknown.length === 0) return
  if (unknown.length === 1) {
    const solved = xorKnown(bucket, members, bytes)
    if (solved !== null) reveal(bucket, unknown[0] ?? 0, solved)
    return
  }
  if (bucket.pending.size >= PENDING_CAP) return
  bucket.pending.set(blockIndex, { members, unknown, data: Uint8Array.from(bytes) })
}

/** The ≤ 64-unknown Gaussian fallback over a bounded batch of pending rows. */
function runGaussian(bucket: Bucket): void {
  const meta = bucket.meta
  if (meta === null || bucket.pending.size === 0) return
  const unknownCount = meta.totalChunks - bucket.chunks.size
  if (unknownCount <= 0 || unknownCount > GAUSSIAN_UNKNOWN_LIMIT) return
  const unknownIndexes: number[] = []
  for (let index = 0; index < meta.totalChunks; index += 1) if (!bucket.chunks.has(index)) unknownIndexes.push(index)
  const columnOf = new Map<number, number>()
  unknownIndexes.forEach((index, column) => columnOf.set(index, column))
  const rows: GaussianRow[] = []
  const rowCap = Math.min(bucket.pending.size, unknownCount, GAUSSIAN_ROW_CAP)
  let taken = 0
  for (const entry of bucket.pending.values()) {
    if (taken >= rowCap) break
    taken += 1
    let mask = 0n
    const rhs = Uint8Array.from(entry.data)
    for (const member of entry.members) {
      const known = bucket.chunks.get(member)
      if (known === undefined) mask |= 1n << BigInt(columnOf.get(member) ?? 0)
      else xorInto(rhs, known)
    }
    rows.push({ mask, rhs })
  }
  for (const solved of solveGaussian(rows, unknownIndexes.length)) {
    const index = unknownIndexes[solved.column]
    if (index !== undefined) reveal(bucket, index, solved.rhs)
  }
}

/** Complete once every chunk is recovered and the M frame is present. */
function maybeComplete(bucket: Bucket): CompleteResult | null {
  const meta = bucket.meta
  if (meta === null || bucket.completed !== null || bucket.chunks.size < meta.totalChunks) return null
  const concatenated = new Uint8Array(meta.totalChunks * meta.chunkSize)
  for (let index = 0; index < meta.totalChunks; index += 1) {
    concatenated.set(bucket.chunks.get(index) ?? new Uint8Array(meta.chunkSize), index * meta.chunkSize)
  }
  const deflated = concatenated.subarray(0, meta.deflateSize)
  let bytes: Uint8Array
  try {
    bytes = unzlibSync(deflated, { out: new Uint8Array(meta.rawSize) })
  } catch {
    bytes = Uint8Array.from(deflated)
  }
  const sha256Ok = sha256Hex(bytes) === meta.sha256 && bytes.length > 0
  const result: CompleteResult = { bytes, sha256Ok, meta }
  bucket.completed = result
  return result
}

/** Create the assembler. */
export function createAssembler(): QrsyncAssembler {
  const buckets = new Map<string, Bucket>()
  let tick = 0

  function createBucket(sid: string, focus: string): Bucket {
    if (buckets.size >= MAX_BUCKETS && !buckets.has(sid)) {
      let victim: string | null = null
      let oldest = Number.POSITIVE_INFINITY
      for (const [existing, candidate] of buckets) {
        if (existing === focus) continue
        if (candidate.touchedAt < oldest) {
          victim = existing
          oldest = candidate.touchedAt
        }
      }
      if (victim !== null) buckets.delete(victim)
    }
    const bucket: Bucket = {
      sid,
      meta: null,
      chunks: new Map(),
      pending: new Map(),
      seen: new Set(),
      stash: [],
      completed: null,
      touchedAt: (tick += 1),
      preMetaIngests: 0,
    }
    buckets.set(sid, bucket)
    return bucket
  }

  function ingestDataBytes(bucket: Bucket, frame: DataFrame, bytes: Uint8Array): AssemblerOutcome {
    if (bucket.meta !== null) {
      if (frame.totalChunks !== bucket.meta.totalChunks) {
        return { type: 'ignored', reason: 'conflicting-total-chunks' }
      }
      if (bytes.length !== bucket.meta.chunkSize) return { type: 'ignored', reason: 'chunk-size-mismatch' }
    }
    if (bucket.seen.has(frame.blockIndex)) {
      return { type: 'duplicate', sid: bucket.sid, recovered: bucket.chunks.size, totalChunks: bucket.meta?.totalChunks ?? null }
    }
    if (bucket.meta === null) {
      // 〔2026-12-29 补 · 安全审查〕Before the meta, `seen` mirrors the stash
      // ring exactly: the evicted oldest entry frees its index again, so the
      // set never exceeds STASH_CAP no matter how many distinct frames come.
      if (bucket.stash.length >= STASH_CAP) {
        const evicted = bucket.stash.shift()
        if (evicted !== undefined) bucket.seen.delete(evicted.blockIndex)
      }
      bucket.stash.push({ blockIndex: frame.blockIndex, totalChunks: frame.totalChunks, data: Uint8Array.from(bytes) })
      bucket.seen.add(frame.blockIndex)
      return { type: 'chunk', sid: bucket.sid, recovered: 0, totalChunks: null }
    }
    // 〔2026-12-29 补 · 安全审查〕With the meta present only systematic
    // indices are tracked; out-of-window coding blocks re-enter through the
    // capped pending table instead of growing the set without bound.
    if (frame.blockIndex < bucket.meta.totalChunks) bucket.seen.add(frame.blockIndex)
    processBlock(bucket, frame.blockIndex, bytes)
    runGaussian(bucket)
    const completed = maybeComplete(bucket)
    if (completed !== null) return { type: 'complete', sid: bucket.sid, ...completed }
    return { type: 'chunk', sid: bucket.sid, recovered: bucket.chunks.size, totalChunks: bucket.meta.totalChunks }
  }

  return {
    ingest(frameText: string): AssemblerOutcome {
      const frame = parseFrame(frameText)
      if (frame === null) return { type: 'ignored', reason: 'not-a-frame' }
      if (frame.type === 'data') {
        const bytes = base91Decode(frame.payload)
        if (bytes === null) return { type: 'ignored', reason: 'undecodable-payload' }
        if (crc32Hex(bytes) !== frame.crc32) return { type: 'bad-crc', sid: frame.sid }
        let bucket = buckets.get(frame.sid)
        if (bucket !== undefined && bucket.meta === null && bucket.preMetaIngests >= PRE_META_INGEST_LIMIT) {
          // 〔2026-12-29 补 · 安全审查〕Fed frames but no meta for too long:
          // dropped and rebuilt from the current frame (see the constant).
          buckets.delete(frame.sid)
          bucket = undefined
        }
        if (bucket === undefined) bucket = createBucket(frame.sid, frame.sid)
        bucket.touchedAt = tick += 1
        if (bucket.meta === null) bucket.preMetaIngests += 1
        return ingestDataBytes(bucket, frame, bytes)
      }
      // Metadata frame: the plausibility gate runs before any bucket is
      // touched — an allocation bomb never creates a session.
      if (!plausibleMeta(frame)) return { type: 'ignored', reason: 'implausible-meta' }
      const existing = buckets.get(frame.sid)
      // Only a DIFFERENT M frame resets the session; a pre-M bucket (stash
      // present, no meta yet) keeps its stash for the replay below.
      const reset = existing !== undefined && existing.meta !== null && !sameMetaShape(existing.meta, frame)
      if (reset) buckets.delete(frame.sid)
      const bucket = existing === undefined || reset ? createBucket(frame.sid, frame.sid) : existing
      bucket.touchedAt = tick += 1
      bucket.meta = frame
      // 〔2026-12-29 补 · 安全审查〕The window is known now: drop the indices
      // the pre-meta stash picked up at or past totalChunks, so `seen` holds
      // in-window entries only from here on.
      for (const index of bucket.seen) {
        if (index >= frame.totalChunks) bucket.seen.delete(index)
      }
      // Replay the pre-M stash in arrival order; a replay may itself complete.
      const stash = bucket.stash
      bucket.stash = []
      for (const entry of stash) {
        if (entry.totalChunks !== frame.totalChunks) continue
        processBlock(bucket, entry.blockIndex, entry.data)
        runGaussian(bucket)
        const completed = maybeComplete(bucket)
        if (completed !== null) return { type: 'complete', sid: bucket.sid, ...completed }
      }
      return { type: 'meta', sid: bucket.sid, recovered: bucket.chunks.size, totalChunks: frame.totalChunks, meta: frame }
    },

    stats(sid: string): AssemblerStats | null {
      const bucket = buckets.get(sid)
      if (bucket === undefined) return null
      return {
        recovered: bucket.chunks.size,
        totalChunks: bucket.meta?.totalChunks ?? null,
        fileName: bucket.meta === null ? null : fileNameOf(bucket.meta),
        completed: bucket.completed !== null,
        sha256Ok: bucket.completed === null ? null : bucket.completed.sha256Ok,
      }
    },

    sids(): string[] {
      return [...buckets.keys()]
    },

    drop(sid: string): void {
      buckets.delete(sid)
    },

    pendingCount(sid: string): number {
      return buckets.get(sid)?.pending.size ?? 0
    },

    seenCount(sid: string): number {
      return buckets.get(sid)?.seen.size ?? 0
    },

    snapshot(sid: string): AssemblerSnapshot | null {
      const bucket = buckets.get(sid)
      if (bucket === undefined) return null
      const meta = bucket.meta
      return {
        sid,
        meta:
          meta === null
            ? null
            : {
                sid: meta.sid,
                enc: meta.enc,
                rawSize: meta.rawSize,
                deflateSize: meta.deflateSize,
                totalChunks: meta.totalChunks,
                chunkSize: meta.chunkSize,
                sha256: meta.sha256,
                fileNameB64: meta.fileNameB64,
              },
        totalChunks: meta?.totalChunks ?? null,
        chunks: [...bucket.chunks.entries()].map(([index, data]) => ({ index, dataB64: bytesToBase64(data) })),
        pending: [...bucket.pending.entries()].map(([blockIndex, entry]) => ({
          blockIndex,
          members: entry.members,
          dataB64: bytesToBase64(entry.data),
        })),
        stashed: bucket.stash.map((entry) => ({
          blockIndex: entry.blockIndex,
          totalChunks: entry.totalChunks,
          dataB64: bytesToBase64(entry.data),
        })),
      }
    },

    hydrate(snapshot: AssemblerSnapshot): void {
      const bucket = createBucket(snapshot.sid, snapshot.sid)
      if (snapshot.meta !== null) bucket.meta = { ...snapshot.meta, type: 'meta' }
      for (const chunk of snapshot.chunks) {
        const bytes = base64ToBytes(chunk.dataB64)
        if (bytes !== null) bucket.chunks.set(chunk.index, bytes)
        // 〔2026-12-29 补 · 安全审查〕In-window indices only, like `ingest`.
        if (bucket.meta === null || chunk.index < bucket.meta.totalChunks) bucket.seen.add(chunk.index)
      }
      for (const pending of snapshot.pending) {
        const data = base64ToBytes(pending.dataB64)
        if (data === null) continue
        // Pending block indices are out-of-window coding blocks; they stay
        // out of `seen` exactly as post-meta ingest keeps them out.
        const unknown = pending.members.filter((member) => !bucket.chunks.has(member))
        if (unknown.length === 1) {
          const solved = xorKnown(bucket, pending.members, data)
          if (solved !== null) reveal(bucket, unknown[0] ?? 0, solved)
        } else if (unknown.length >= 2 && bucket.pending.size < PENDING_CAP) {
          bucket.pending.set(pending.blockIndex, { members: pending.members, unknown, data })
        }
      }
      for (const stashed of snapshot.stashed) {
        const data = base64ToBytes(stashed.dataB64)
        if (data === null) continue
        if (bucket.stash.length >= STASH_CAP) {
          const evicted = bucket.stash.shift()
          if (evicted !== undefined) bucket.seen.delete(evicted.blockIndex)
        }
        bucket.stash.push({ blockIndex: stashed.blockIndex, totalChunks: stashed.totalChunks, data })
        bucket.seen.add(stashed.blockIndex)
      }
    },
  }
}
