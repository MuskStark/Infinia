import type { Event } from '@infinia/v2-protocol'

/**
 * In-memory fan-out for protocol events (plan §3.3). The composition root
 * wires the agent services' `publish` callback into `publish`, the SSE routes
 * into `subscribe`, and `replay` behind `Last-Event-ID`.
 *
 * The replay log is deliberately in-memory only: it backs the cross-session
 * stream (`?sessionId` absent), while one session's history comes from the
 * session log (the wiring card's log-backed replay).
 *
 * The log is a BOUNDED ring buffer (〔2026-12-13 补 · 代码审查〕, specs/http
 * R46): at most `logCapacity` events (default `DEFAULT_LOG_CAPACITY` = 4096)
 * stay resident, the newest evicting the oldest. Token-delta frames otherwise
 * accumulated for the whole process lifetime. A resume whose `Last-Event-ID`
 * predates evicted events is reported through `replayIsTruncated` so the SSE
 * route can mark the gap instead of pretending the replay is complete.
 */

type EventHandler = (event: Event) => void

/** Unsubscribe handle; idempotent. */
export type Unsubscribe = () => void

/** Default resident events of the replay ring buffer (specs/http R46). */
export const DEFAULT_LOG_CAPACITY = 4096

export interface EventBusOptions {
  /** Resident events of the replay log; must be at least 1. */
  logCapacity?: number
}

export class InMemoryEventBus {
  private readonly handlers = new Set<EventHandler>()
  private readonly log: Event[] = []
  private readonly capacity: number
  /** Index of the oldest retained entry inside `log` (ring buffer). */
  private head = 0
  private size = 0
  /** Events evicted so far. */
  private evicted = 0
  /** Highest `seq` among the evicted events; -1 while nothing was evicted. */
  private evictedMaxSeq = -1

  constructor(options: EventBusOptions = {}) {
    const capacity = options.logCapacity ?? DEFAULT_LOG_CAPACITY
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new RangeError(`EventBus logCapacity must be an integer >= 1, got ${capacity}`)
    }
    this.capacity = capacity
  }

  /** Registers a live-event sink; returns the unsubscribe handle. */
  subscribe(handler: EventHandler): Unsubscribe {
    this.handlers.add(handler)
    return () => {
      this.handlers.delete(handler)
    }
  }

  /** Delivers an event to every current subscriber and appends to the log. */
  publish(event: Event): void {
    if (this.size < this.capacity) {
      this.log.push(event)
      this.size += 1
    } else {
      const outgoing = this.log[this.head] as Event
      this.evicted += 1
      if (outgoing.seq > this.evictedMaxSeq) this.evictedMaxSeq = outgoing.seq
      this.log[this.head] = event
      this.head = (this.head + 1) % this.capacity
    }
    for (const handler of [...this.handlers]) {
      handler(event)
    }
  }

  /** Iterates the retained events, oldest first. */
  private *retained(): Generator<Event> {
    for (let index = 0; index < this.size; index += 1) {
      yield this.log[(this.head + index) % this.capacity] as Event
    }
  }

  /**
   * Events with `seq > afterSeq` for one session — or for every session when
   * `sessionId` is null — in append order, among the retained ones.
   */
  replay(sessionId: string | null, afterSeq: number): Event[] {
    const matches: Event[] = []
    for (const event of this.retained()) {
      if ((sessionId === null || event.sessionId === sessionId) && event.seq > afterSeq) {
        matches.push(event)
      }
    }
    return matches
  }

  /** Events evicted from the log so far. */
  evictedCount(): number {
    return this.evicted
  }

  /**
   * True when events with `seq > afterSeq` have been evicted, i.e. a replay
   * from `afterSeq` cannot be complete. Conservative: the evicted maximum is
   * compared across every session.
   */
  replayIsTruncated(afterSeq: number): boolean {
    return this.evictedMaxSeq > afterSeq
  }

  /** Current subscriber count; used by tests to verify disconnect cleanup. */
  subscriberCount(): number {
    return this.handlers.size
  }
}
