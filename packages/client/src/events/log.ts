import type { Event } from '@infinia/v2-protocol'

// EventLog (frontend plan §2.3, card F0.4): the ordered, deduplicated stream
// buffer the session reducer (F0.5) will mount on. Keeps events sorted by seq
// so reconnect replays and out-of-order arrivals converge to one canonical
// order; duplicates (same seq) are dropped without notifying subscribers.

export class EventLog {
  #events: Event[] = []
  /** The seqs in `#events`: a duplicate check must not scan the log (a history replay pushes thousands of frames). */
  #seqs = new Set<number>()
  #listeners = new Set<(event: Event) => void>()

  /** Accepts an event: duplicates are dropped, everything else is stored sorted. */
  push(event: Event): void {
    if (this.#seqs.has(event.seq)) return
    this.#seqs.add(event.seq)
    const last = this.#events.length > 0 ? this.#events[this.#events.length - 1] : undefined
    if (last === undefined || event.seq > last.seq) {
      this.#events.push(event)
    } else {
      const index = this.#events.findIndex((existing) => existing.seq > event.seq)
      this.#events.splice(index === -1 ? this.#events.length : index, 0, event)
    }
    for (const listener of this.#listeners) listener(event)
  }

  /** Live subscription to accepted events; returns an unsubscribe function. */
  subscribe(listener: (event: Event) => void): () => void {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  /** Snapshot of the stored events, in seq order. */
  all(): Event[] {
    return [...this.#events]
  }

  /** Highest seq stored, or null while empty. */
  lastSeq(): number | null {
    const last = this.#events.length > 0 ? this.#events[this.#events.length - 1] : undefined
    return last === undefined ? null : last.seq
  }

  /** Drops all stored events; subscriptions stay intact. */
  reset(): void {
    this.#events = []
    this.#seqs.clear()
  }
}
