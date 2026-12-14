import { errorMessage } from '../turn/frames.js'
import type { QueuedTurn } from './state.js'
import type { SessionRuntime } from './session-wiring.js'

/**
 * S-01 R15 queue continuation (card R1.6), extracted from
 * `service-orchestrator.ts` (500-line rule): restored queue items run in
 * position order once the session is idle again.
 */

/** Runs the next restored queue item when the machine is idle; keeps order. */
export function continueRecoveredQueue(runtime: SessionRuntime): void {
  if (runtime.machine.status !== 'idle') return
  const next: QueuedTurn | undefined = runtime.recoveredQueue[0]
  if (next === undefined) return
  runtime.recoveredQueue = runtime.recoveredQueue.slice(1)
  try {
    void runtime.machine.startQueued(next.turnId, { text: next.text })
  } catch (error) {
    // E.g. no model configured (R3): the item stays in the log's queue.
    runtime.logger.warn('could not continue the restored queue', {
      turnId: next.turnId,
      message: errorMessage(error),
    })
    runtime.recoveredQueue = [next, ...runtime.recoveredQueue]
  }
}
