/**
 * The in-memory transfer stores of the built-in `qrsync` server (specs/qrsync
 * 概念 会话生命周期): send sessions hold a `Prepared` payload whose frames are
 * generated on demand (capacity 3, idle 30 min, access-refreshed LRU); save
 * sessions accumulate received bytes until commit (capacity 4, idle 30 min,
 * per-session ≤ 64 MiB, aggregate ≤ 64 MiB). All time comes from the injected
 * clock; sweeping is lazy on every access, never a background timer.
 */

import { randomBytes } from 'node:crypto'

import type { Clock } from '@infinia/v2-protocol'
import type { Prepared } from '@infinia/v2-qrsync-protocol'

export const SEND_CAPACITY = 3
export const SAVE_CAPACITY = 4
export const TTL_MS = 30 * 60 * 1000
export const SESSION_BYTES_CAP = 64 * 1024 * 1024
export const APPEND_CHUNK_CAP = 512 * 1024

/** Default id source: `qs-`/`sv-` plus 12 lowercase hex (6 random bytes). */
export function randomSessionId(prefix: string): string {
  return `${prefix}${randomBytes(6).toString('hex')}`
}

interface Entry {
  createdAt: number
  lastAccess: number
}

/** One prepared send session (R4: frames generate on demand from it). */
export interface SendEntry extends Entry {
  readonly transferId: string
  readonly prepared: Prepared
}

/** One accumulating save session (R7). */
export interface SaveEntry extends Entry {
  readonly saveId: string
  readonly fileName: string
  readonly size: number
  readonly declaredSha256: string | null
  bytes: Uint8Array
  /** Number of accepted `save_append` calls (the history row's `chunks`). */
  appends: number
}

/** LRU + TTL store of prepared send sessions. */
export class SendSessions {
  private readonly entries = new Map<string, SendEntry>()

  constructor(
    private readonly clock: Clock,
    private readonly newId: (prefix: string) => string = randomSessionId,
    private readonly capacity: number = SEND_CAPACITY,
    private readonly ttlMs: number = TTL_MS,
  ) {}

  /** Register a prepared payload; at capacity the least-recently-used session is evicted. */
  register(prepared: Prepared): SendEntry {
    this.sweep()
    while (this.entries.size >= this.capacity) {
      const oldest = [...this.entries.values()].sort((a, b) => a.lastAccess - b.lastAccess)[0]
      if (oldest === undefined) break
      this.entries.delete(oldest.transferId)
    }
    const now = this.clock.now()
    const entry: SendEntry = { transferId: this.newId('qs-'), prepared, createdAt: now, lastAccess: now }
    this.entries.set(entry.transferId, entry)
    return entry
  }

  /** The live session, refreshing its TTL/access order; `undefined` when unknown or expired. */
  get(transferId: string): SendEntry | undefined {
    this.sweep()
    const entry = this.entries.get(transferId)
    if (entry === undefined) return undefined
    entry.lastAccess = this.clock.now()
    return entry
  }

  /** Release immediately (R5); true when the id existed. */
  end(transferId: string): boolean {
    this.sweep()
    return this.entries.delete(transferId)
  }

  get size(): number {
    this.sweep()
    return this.entries.size
  }

  private sweep(): void {
    const deadline = this.clock.now() - this.ttlMs
    for (const [id, entry] of this.entries) if (entry.lastAccess < deadline) this.entries.delete(id)
  }
}

/** Why an append or open was refused. */
export type SaveRefusal = 'capacity' | 'session-bytes' | 'aggregate-bytes' | 'size-exceeded'

/** LRU-free TTL store of accumulating save sessions. */
export class SaveSessions {
  private readonly entries = new Map<string, SaveEntry>()
  private totalBytes = 0

  constructor(
    private readonly clock: Clock,
    private readonly newId: (prefix: string) => string = randomSessionId,
    private readonly capacity: number = SAVE_CAPACITY,
    private readonly ttlMs: number = TTL_MS,
    private readonly bytesCap: number = SESSION_BYTES_CAP,
  ) {}

  /**
   * Open a save session; `null` with the refusal reason when the store is at
   * capacity or the declared size busts the per-session or aggregate cap.
   */
  open(fileName: string, size: number, declaredSha256: string | null): { entry: SaveEntry } | { refusal: SaveRefusal } {
    this.sweep()
    if (size > this.bytesCap) return { refusal: 'session-bytes' }
    if (this.totalBytes + size > this.bytesCap) return { refusal: 'aggregate-bytes' }
    if (this.entries.size >= this.capacity) return { refusal: 'capacity' }
    const now = this.clock.now()
    const entry: SaveEntry = {
      saveId: this.newId('sv-'),
      fileName,
      size,
      declaredSha256,
      bytes: new Uint8Array(0),
      appends: 0,
      createdAt: now,
      lastAccess: now,
    }
    this.entries.set(entry.saveId, entry)
    return { entry }
  }

  /** The live session, refreshing its TTL; `undefined` when unknown or expired. */
  get(saveId: string): SaveEntry | undefined {
    this.sweep()
    const entry = this.entries.get(saveId)
    if (entry === undefined) return undefined
    entry.lastAccess = this.clock.now()
    return entry
  }

  /** Append decoded bytes; refuses without touching the session when the caps would bust. */
  append(saveId: string, chunk: Uint8Array): { entry: SaveEntry } | { refusal: SaveRefusal } {
    this.sweep()
    const entry = this.entries.get(saveId)
    if (entry === undefined) return { refusal: 'capacity' }
    if (chunk.length > APPEND_CHUNK_CAP) return { refusal: 'size-exceeded' }
    if (chunk.length > 0 && entry.bytes.length + chunk.length > Math.min(entry.size, this.bytesCap)) {
      return { refusal: 'size-exceeded' }
    }
    if (this.totalBytes + chunk.length > this.bytesCap) return { refusal: 'aggregate-bytes' }
    const merged = new Uint8Array(entry.bytes.length + chunk.length)
    merged.set(entry.bytes)
    merged.set(chunk, entry.bytes.length)
    entry.bytes = merged
    entry.appends += 1
    this.totalBytes += chunk.length
    entry.lastAccess = this.clock.now()
    return { entry }
  }

  /** Drop the session and free its aggregate bytes; true when the id existed. */
  drop(saveId: string): boolean {
    this.sweep()
    const entry = this.entries.get(saveId)
    if (entry === undefined) return false
    this.totalBytes -= entry.bytes.length
    this.entries.delete(saveId)
    return true
  }

  get size(): number {
    this.sweep()
    return this.entries.size
  }

  get aggregateBytes(): number {
    this.sweep()
    return this.totalBytes
  }

  private sweep(): void {
    const deadline = this.clock.now() - this.ttlMs
    for (const [id, entry] of this.entries) {
      if (entry.lastAccess < deadline) {
        this.totalBytes -= entry.bytes.length
        this.entries.delete(id)
      }
    }
  }
}
