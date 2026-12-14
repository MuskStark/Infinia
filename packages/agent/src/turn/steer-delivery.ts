/// <reference types="node" />

import type { ChatMessage, TurnInput } from '@infinia/v2-protocol'

import type { TurnFrame } from './frames.js'
import { DEFAULT_MENTION_MAX_BYTES, buildUserMessage } from './input-expansion.js'
import type { AttachmentLoader } from './input-expansion.js'
import type { PendingQueue } from './pending-queue.js'
import type { ActiveTurn, PendingItem } from './types.js'

/**
 * Steer delivery at a model boundary (S-01 R13/R25〔2026-12-13 补 · 代码审查〕),
 * extracted from `machine.ts` so it stays under the 500-line gate. Items are
 * taken one at a time and each is re-checked against the stop condition, so a
 * turn that is being cancelled or has hit the wall clock never dequeues a
 * steer: an item that was not delivered stays pending and continues as a turn
 * of its own at the terminal frame (R15/R18).
 */

/** What the delivery needs from the owning machine. */
export interface SteerDeliveryDeps {
  pending: Pick<PendingQueue, 'dequeueFirstSteer'>
  active: Pick<ActiveTurn, 'controller'>
  cancelRequested: boolean
  loader: AttachmentLoader | undefined
  mentionMaxBytes: number
  sessionId: string
  history: ChatMessage[]
  /** R31: new user input entering the turn resets the repeated-call streak. */
  onDequeued(): void
  publish(frame: TurnFrame): void
  envelope(turnId: string): { ts: string; sessionId: string; turnId: string }
}

/** R17/R10: true once the turn must stop — nothing more is delivered. */
export function steerDeliveryStopped(deps: Pick<SteerDeliveryDeps, 'active' | 'cancelRequested'>): boolean {
  return deps.cancelRequested || deps.active.controller.signal.aborted
}

/** R13: deliver every steer item of this boundary, expanded like a start (R25). */
export async function deliverSteerItems(deps: SteerDeliveryDeps): Promise<void> {
  const maxBytes = deps.mentionMaxBytes ?? DEFAULT_MENTION_MAX_BYTES
  let delivered = false
  for (;;) {
    if (steerDeliveryStopped(deps)) break
    const item = deps.pending.dequeueFirstSteer()
    if (item === undefined) break
    if (!delivered) {
      delivered = true
      deps.onDequeued()
    }
    publishSteerStarted(deps, item)
    deps.history.push(
      deps.loader === undefined
        ? { role: 'user', content: [{ type: 'text', text: item.input.text }] }
        : await buildUserMessage(item.input, deps.loader, maxBytes, deps.sessionId),
    )
  }
}

/** R13: the steer item's own `turn.started` (full input, verbatim). */
function publishSteerStarted(deps: SteerDeliveryDeps, item: PendingItem): void {
  const envelope = deps.envelope(item.turnId)
  const input: TurnInput = item.input
  deps.publish({ ...envelope, type: 'turn.started', payload: { turnId: item.turnId, input } })
}
