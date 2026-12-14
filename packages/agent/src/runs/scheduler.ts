import type { Clock, ClockTimer, Logger } from '@infinia/v2-protocol'

import type { StoredSchedule } from './schedule-record.js'
import type { DeliveryOutcome } from './schedule-service.js'

/**
 * The schedule tick loop (S-11 服务层, card R2.9): every `tickMs` (default
 * 15 s, the F3.4 refresh cadence) collect the enabled schedules whose
 * persisted `nextFireAt` is due (`nextFireAt <= now`, R5) and deliver each
 * once; after the whole batch the next beat is persisted per schedule. The
 * first beat runs one `tickMs` after `start()`; catch-up for an outage
 * happens on that first beat, at most once per schedule (R4/E6). Timers come
 * from the injectable `Clock` so tests drive the loop with a fake clock.
 */

/** Default tick cadence: 15 s (S-11 概念「调度 tick」). */
export const DEFAULT_TICK_MS = 15_000

/** The ScheduleService surface the loop needs (structural, for tests). */
export interface ScheduleTickPort {
  dueSchedules(now: number): Promise<StoredSchedule[]>
  deliver(schedule: StoredSchedule): Promise<DeliveryOutcome>
  advanceAfterFire(scheduleId: string, firedAtMs: number): Promise<StoredSchedule | null>
}

export interface SchedulerDeps {
  clock: Clock
  schedules: ScheduleTickPort
  /** Observes each delivery (audit logging, SSE interest, tests). */
  onFire?: (schedule: StoredSchedule, outcome: DeliveryOutcome) => void
  /** Tick cadence in ms; defaults to {@link DEFAULT_TICK_MS}. */
  tickMs?: number
  logger?: Logger
}

export class Scheduler {
  private readonly deps: SchedulerDeps
  private readonly tickMs: number
  private timer: ClockTimer | null = null
  private running = false
  /** Serialization: ticks queue behind the in-flight one instead of overlapping. */
  private chain: Promise<unknown> = Promise.resolve()

  constructor(deps: SchedulerDeps) {
    this.deps = deps
    this.tickMs = deps.tickMs ?? DEFAULT_TICK_MS
  }

  isRunning(): boolean {
    return this.running
  }

  /** Starts the loop; idempotent. The first beat is one `tickMs` later. */
  start(): void {
    if (this.running) return
    this.running = true
    const loop = (): void => {
      if (!this.running) return
      void this.tick().catch(() => {})
      this.timer = this.deps.clock.setTimeout(loop, this.tickMs)
    }
    this.timer = this.deps.clock.setTimeout(loop, this.tickMs)
  }

  /** Stops the loop; idempotent. An in-flight tick still finishes. */
  stop(): void {
    this.running = false
    if (this.timer !== null) {
      this.deps.clock.clearTimeout(this.timer)
      this.timer = null
    }
  }

  /**
   * One beat: deliver every due schedule, then re-lay its beat from the
   * actual fire moment. Returns the number of deliveries. Concurrent calls
   * queue behind the in-flight beat — no beat is dropped and no two beats
   * overlap (R5).
   */
  tick(): Promise<number> {
    const beat = this.chain.then(async (): Promise<number> => {
      const now = this.deps.clock.now()
      const due = await this.deps.schedules.dueSchedules(now)
      let delivered = 0
      for (const schedule of due) {
        const firedAtMs = this.deps.clock.now()
        const outcome = await this.deps.schedules.deliver(schedule)
        await this.deps.schedules.advanceAfterFire(schedule.id, firedAtMs)
        this.deps.onFire?.(schedule, outcome)
        delivered += 1
      }
      return delivered
    })
    this.chain = beat.catch(() => undefined)
    return beat
  }
}
