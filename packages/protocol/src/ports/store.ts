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

/**
 * Seed for an absent counter: a plain number, or a lazy fallback evaluated
 * only when the counter does not exist yet (the upgrade path for counters
 * that previously lived as derived values, e.g. "the ledger's size").
 */
export type CounterSeed = number | (() => number | Promise<number>)

export interface StorePort {
  // --- key-value state -----------------------------------------------------

  /** Value for `key`, or `null` when absent. */
  get(key: string): Promise<JsonValue | null>

  /** Upsert `key`; the write must be durable when the method resolves. */
  set(key: string, value: JsonValue): Promise<void>

  /**
   * Atomic insert (2026-12-30 安全审查, S-11 R17): store `value` at `key`
   * only when the key does not exist, and resolve `true` when THIS caller
   * created it, `false` when the key already existed (the stored value is
   * left untouched). The check-and-write must be one indivisible step — a
   * single `INSERT … ON CONFLICT DO NOTHING` on a unique key for a durable
   * implementation — so of any number of concurrent callers of one key
   * exactly one receives `true`. The webhook event-id dedupe claims
   * `(webhookId, eventId)` with it; a read-then-write there would let two
   * concurrent deliveries of one event id both start a run.
   */
  setIfAbsent(key: string, value: JsonValue): Promise<boolean>

  /** Remove `key`; resolves `true` when a value existed. */
  delete(key: string): Promise<boolean>

  /** Keys starting with `prefix`, sorted ascending. */
  list(prefix: string): Promise<string[]>

  /**
   * Atomically increments the named counter and returns its new value (1 on
   * first use). The counter's state is the JSON number stored at key `name` —
   * a counter is an ordinary key, so a number written there before this
   * method existed (a legacy sequence key) is adopted automatically, and an
   * implementation may realize the whole read-modify-write as one
   * transactional kv upsert. An absent counter adopts `seed` (default 0) and
   * the first call returns `seed + 1`; an existing counter ignores `seed`.
   * 〔2026-12-29 补 · 安全审查〕Implementations must persist before resolving
   * and must never re-issue a value: concurrent callers of one name each get
   * a distinct value, across restarts alike. A single-process implementation
   * satisfies the atomicity by serializing per name.
   */
  nextCounter(name: string, seed?: CounterSeed): Promise<number>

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
