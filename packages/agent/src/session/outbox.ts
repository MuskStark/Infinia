import type { Event } from '@infinia/v2-protocol'

import { foldEvent } from './fold.js'
import { SessionError } from './errors.js'
import { sessionErrorFrom } from './orchestration-errors.js'
import type { SessionLogService } from './service.js'
import type { OutboxEntry, PublishEvent, SessionRuntime } from './session-wiring.js'

/**
 * The append → publish pipeline of a session (S-04 R2), shared by every
 * session of a service: `seq` from the log, fold, then publish — one item per
 * session at a time, so order = `seq` order. A failed item fails the session
 * and drops what was still queued behind it.
 */
export class SessionOutbox {
  constructor(
    private readonly logs: SessionLogService,
    private readonly publish: PublishEvent,
  ) {}

  enqueue(runtime: SessionRuntime, entry: OutboxEntry): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      runtime.outbox.push({ entry, resolve, reject })
      void this.drain(runtime)
    })
  }

  private async drain(runtime: SessionRuntime): Promise<void> {
    if (runtime.draining) return
    runtime.draining = true
    try {
      for (;;) {
        const job = runtime.outbox.shift()
        if (job === undefined) break
        try {
          await this.deliver(runtime, job.entry)
          job.resolve()
        } catch (error) {
          runtime.error = sessionErrorFrom(error)
          this.dropQueued(runtime, runtime.error)
          job.reject(error)
        }
      }
    } finally {
      runtime.draining = false
    }
  }

  /**
   * Fails every job still queued behind the current one with `error`: a caller
   * awaiting `enqueue` must always settle, never hang on a dropped frame.
   */
  dropQueued(runtime: SessionRuntime, error: Error): void {
    const queued = runtime.outbox.splice(0, runtime.outbox.length)
    for (const job of queued) job.reject(error)
  }

  private async deliver(runtime: SessionRuntime, entry: OutboxEntry): Promise<void> {
    if (entry.kind === 'event') {
      // Already appended (rewind marker, deletion); publish only.
      this.publish(entry.event)
      return
    }
    const seq = await this.logs.append(runtime.state.id, entry.frame)
    const event = { ...entry.frame, seq } as Event
    foldEvent(runtime.state, event)
    this.publish(event)
  }
}
