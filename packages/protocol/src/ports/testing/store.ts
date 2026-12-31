import type { Event } from '../../events.js'
import type { JsonValue } from '../../http/workflow.js'
import type { CounterSeed, StoreCopyOptions, StorePort, StoreReadOptions, SessionEventInput } from '../store.js'
import { PortError } from './port-error.js'

/** Spread helper that keeps the frame's literal `type`/payload shape. */
function withSeq<E extends SessionEventInput>(event: E, seq: number): E & { seq: number } {
  return { ...event, seq }
}

/** Spread helper for the fork copy: rewrite `sessionId`, keep the frame shape. */
function withSessionId<E extends Event>(event: E, sessionId: string): E & { sessionId: string } {
  return { ...event, sessionId }
}

/**
 * In-memory `StorePort`, fully functional so R1.5/R1.6 tests run against real
 * semantics: per-session frame lists with a monotonic store-assigned `seq`,
 * `afterSeq` filtering, truncation, fork via `copy` (rejecting an existing
 * target), and a plain key-value map. The `seq` counter lives out of band
 * (S-04 R4): `truncate` never rewinds it, so a `seq` is never re-issued after
 * a rewind — appends continue from the pre-truncation maximum — and
 * `deleteSession` drops the counter together with the log (S-04 R21). Logs
 * corrupt on demand via `seedCorruptLine` for the `SESSION_LOG_CORRUPT` path.
 */
export class FakeStorePort implements StorePort {
  private readonly kv = new Map<string, JsonValue>()
  private readonly logs = new Map<string, Event[]>()
  /** Pre-seeded undecodable lines, surfaced by `read` as corrupt-frame errors. */
  private readonly corrupt = new Set<string>()
  /** Durable per-session seq counters, independent of the retained frames. */
  private readonly counters = new Map<string, number>()
  /** Per-name chains for `nextCounter`: the seed may await, so the
   * read-modify-write must never interleave (2026-12-29 安全审查). */
  private readonly counterLocks = new Map<string, Promise<number>>()

  // --- key-value ------------------------------------------------------------

  async get(key: string): Promise<JsonValue | null> {
    return this.kv.get(key) ?? null
  }

  async set(key: string, value: JsonValue): Promise<void> {
    this.kv.set(key, value)
  }

  /**
   * Atomic insert (2026-12-30 安全审查): the check and the write sit in one
   * synchronous stretch — no await in between — so under the single-threaded
   * event loop no other caller can interleave, the same guarantee the SQLite
   * `ON CONFLICT DO NOTHING` statement gives.
   */
  async setIfAbsent(key: string, value: JsonValue): Promise<boolean> {
    if (this.kv.has(key)) return false
    this.kv.set(key, value)
    return true
  }

  async delete(key: string): Promise<boolean> {
    return this.kv.delete(key)
  }

  async list(prefix: string): Promise<string[]> {
    return [...this.kv.keys()].filter((key) => key.startsWith(prefix)).sort()
  }

  async nextCounter(name: string, seed?: CounterSeed): Promise<number> {
    const last = this.counterLocks.get(name) ?? Promise.resolve(0)
    const step = last.catch(() => 0).then(() => this.stepCounter(name, seed))
    this.counterLocks.set(name, step)
    // The chain keeps only unsettled promises alive; drop the entry once the
    // step settles so a burst of names cannot grow the map unboundedly.
    void step.finally(() => {
      if (this.counterLocks.get(name) === step) this.counterLocks.delete(name)
    })
    return step
  }

  private async stepCounter(name: string, seed?: CounterSeed): Promise<number> {
    // The counter state is the kv number at `name` (the port contract).
    const raw = this.kv.get(name) ?? null
    let base = 0
    if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0) base = raw
    else if (seed !== undefined) {
      const value = typeof seed === 'function' ? await seed() : seed
      if (typeof value === 'number' && Number.isInteger(value) && value >= 0) base = value
    }
    const next = base + 1
    this.kv.set(name, next)
    return next
  }

  // --- session log ----------------------------------------------------------

  async append(sessionId: string, event: SessionEventInput): Promise<number> {
    const log = this.logs.get(sessionId) ?? []
    // R4: the counter survives truncation, so appends after `truncate`
    // continue from the pre-truncation maximum and never re-issue a `seq`.
    const seq = (this.counters.get(sessionId) ?? 0) + 1
    log.push(withSeq(event, seq))
    this.logs.set(sessionId, log)
    this.counters.set(sessionId, seq)
    return seq
  }

  async read(sessionId: string, options?: StoreReadOptions): Promise<Event[]> {
    if (this.corrupt.has(sessionId)) {
      throw new PortError('SESSION_LOG_CORRUPT', `log of '${sessionId}' has an undecodable line`)
    }
    const afterSeq = options?.afterSeq ?? 0
    return (this.logs.get(sessionId) ?? []).filter((event) => event.seq > afterSeq)
  }

  async truncate(sessionId: string, throughSeq: number): Promise<void> {
    const log = this.logs.get(sessionId)
    if (log !== undefined) this.logs.set(sessionId, log.filter((event) => event.seq <= throughSeq))
  }

  async copy(fromSessionId: string, toSessionId: string, options?: StoreCopyOptions): Promise<number> {
    if (this.logs.has(toSessionId) || this.corrupt.has(toSessionId)) {
      throw new PortError('SESSION_LOG_EXISTS', `target log '${toSessionId}' already exists`)
    }
    const source = this.logs.get(fromSessionId)
    if (source === undefined) return 0
    const throughSeq = options?.throughSeq ?? Number.POSITIVE_INFINITY
    const copied = source
      .filter((event) => event.seq <= throughSeq)
      .map((event) => withSessionId(event, toSessionId))
    this.logs.set(toSessionId, copied)
    const last = copied[copied.length - 1]
    if (last !== undefined) this.counters.set(toSessionId, last.seq)
    return copied.length
  }

  async deleteSession(sessionId: string): Promise<void> {
    this.logs.delete(sessionId)
    this.corrupt.delete(sessionId)
    this.counters.delete(sessionId)
  }

  async listSessions(): Promise<string[]> {
    return [...this.logs.keys()].sort()
  }

  // --- test hooks -----------------------------------------------------------

  /** Mark a session log as containing an undecodable line (R1.5 corrupt path). */
  seedCorruptLine(sessionId: string): void {
    this.corrupt.add(sessionId)
  }

  /** Frames currently stored for a session (test introspection). */
  storedFrames(sessionId: string): readonly Event[] {
    return this.logs.get(sessionId) ?? []
  }
}
