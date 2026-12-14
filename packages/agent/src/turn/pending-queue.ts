import type { TurnInput } from '@infinia/v2-protocol'

import type { PendingItem, QueuedAcceptance } from './types.js'

/** What the queue needs from its owning machine. */
export interface PendingQueueCallbacks {
  /** New `t_` id for each accepted item (the machine's allocator). */
  allocateTurnId(): string
  /** Publishes the `turn.queued` frame of one accepted or re-numbered item. */
  publishQueued(item: { turnId: string; position: number; text: string }): void
}

/**
 * Steer/queue pending list (S-01 R12–R16): FIFO by acceptance order, each
 * item keeps its full input; steer items take effect at the next model
 * boundary (R13), queue items at the next turn terminal (R15). Extracted
 * verbatim from the turn machine so `machine.ts` stays under the 500-line
 * gate — behavior unchanged.
 */
export class PendingQueue {
  private readonly items: PendingItem[] = []

  constructor(private readonly callbacks: PendingQueueCallbacks) {}

  /** Number of items still waiting. */
  get length(): number {
    return this.items.length
  }

  /** R12/R14: accept one item; the receipt carries the id and position. */
  accept(input: TurnInput, mode: 'steer' | 'queue'): QueuedAcceptance {
    const turnId = this.callbacks.allocateTurnId()
    const position = this.items.length + 1
    this.items.push({ turnId, input, mode, position })
    this.callbacks.publishQueued({ turnId, position, text: input.text })
    return { turnId, position }
  }

  /** R16 PATCH: replace the queued text (no frame); `null` when not queued. */
  edit(turnId: string, text: string): number | null {
    const item = this.items.find((candidate) => candidate.turnId === turnId)
    if (item === undefined) return null
    item.input = { ...item.input, text }
    return item.position
  }

  /**
   * R16 DELETE: drop the item (no dedicated frame); the rest are re-numbered
   * 1..n and each re-issues its `turn.queued` (same `turnId` overrides the
   * old fold entry, S-04 R8). `false` when not queued.
   */
  drop(turnId: string): boolean {
    const index = this.items.findIndex((candidate) => candidate.turnId === turnId)
    if (index === -1) return false
    this.items.splice(index, 1)
    this.renumber()
    return true
  }

  /** R16 POST `…/queue/:turnId/steer`: queue → steer (next boundary). */
  promote(turnId: string): boolean {
    const item = this.items.find((candidate) => candidate.turnId === turnId)
    if (item === undefined || item.mode === 'steer') return false
    item.mode = 'steer'
    return true
  }

  /** R13: splice out every steer item in FIFO order for boundary delivery. */
  dequeueSteer(): PendingItem[] {
    const dequeued: PendingItem[] = []
    for (let item = this.dequeueFirstSteer(); item !== undefined; item = this.dequeueFirstSteer()) {
      dequeued.push(item)
    }
    return dequeued
  }

  /**
   * R13〔2026-12-13 补 · 代码审查〕: the first (FIFO) steer item, or `undefined`
   * — one at a time so the caller can re-check cancel / wall clock per item.
   */
  dequeueFirstSteer(): PendingItem | undefined {
    const index = this.items.findIndex((item) => item.mode === 'steer')
    if (index === -1) return undefined
    return this.items.splice(index, 1)[0]
  }

  /** 〔2026-12-13 补 · 代码审查〕: drop every pending item (session removed). */
  clear(): void {
    this.items.length = 0
  }

  /** R15: the smallest-position item, or `undefined` when empty. */
  shift(): PendingItem | undefined {
    return this.items.shift()
  }

  /** Re-number the remaining items 1..n and re-emit their `turn.queued`. */
  private renumber(): void {
    this.items.forEach((item, index) => {
      item.position = index + 1
      this.callbacks.publishQueued({ turnId: item.turnId, position: item.position, text: item.input.text })
    })
  }
}
