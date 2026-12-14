import type { Event } from '../events.js'
import type { JsonValue } from '../http/workflow.js'

/**
 * Storage port (plan §2.1 adapters/src/storage): key-value state plus the
 * append-only session log (plan §3.7). The log holds §3.3 frames; R1.5 folds,
 * forks, rewinds and replays on top of these methods.
 */

/** `Omit` that distributes over the frame union so `type` stays discriminable. */
type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never

/** A frame ready to append: everything except `seq`, which the store assigns. */
export type SessionEventInput = DistributiveOmit<Event, 'seq'>

export interface StoreReadOptions {
  /** Return only frames with `seq` greater than this (R1.5 replay). */
  afterSeq?: number
}

export interface StoreCopyOptions {
  /** Copy only frames with `seq` up to and including this (R1.5 fork). */
  throughSeq?: number
}

export interface StorePort {
  // --- key-value state -----------------------------------------------------

  /** Value for `key`, or `null` when absent. */
  get(key: string): Promise<JsonValue | null>

  /** Upsert `key`; the write must be durable when the method resolves. */
  set(key: string, value: JsonValue): Promise<void>

  /** Remove `key`; resolves `true` when a value existed. */
  delete(key: string): Promise<boolean>

  /** Keys starting with `prefix`, sorted ascending. */
  list(prefix: string): Promise<string[]>

  // --- session log ---------------------------------------------------------

  /**
   * Append one frame to a session log and assign the next monotonic `seq`
   * (starting at 1). Implementations must persist before resolving so the
   * returned `seq` is never re-issued, even across restarts.
   */
  append(sessionId: string, event: SessionEventInput): Promise<number>

  /**
   * Frames of a session in ascending `seq` order; unknown sessions read as
   * `[]` (never an error).
   */
  read(sessionId: string, options?: StoreReadOptions): Promise<Event[]>

  /**
   * Rewind (R1.5): remove every frame with `seq` greater than `throughSeq`.
   * No-op for unknown sessions.
   */
  truncate(sessionId: string, throughSeq: number): Promise<void>

  /**
   * Fork support (R1.5): copy frames with `seq` up to `throughSeq` (default:
   * all) from `fromSessionId` into `toSessionId`, rewriting each frame's
   * `sessionId`. Implementations must reject when the target log already
   * exists — a fork never merges. Resolves with the number of copied frames.
   */
  copy(fromSessionId: string, toSessionId: string, options?: StoreCopyOptions): Promise<number>

  /** Drop a session log entirely; no-op for unknown sessions. */
  deleteSession(sessionId: string): Promise<void>

  /**
   * Ids of every session that has at least one stored frame, sorted
   * ascending — the startup recovery list (`SessionService.recover`).
   */
  listSessions(): Promise<string[]>
}
