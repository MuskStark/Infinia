import type { Clock, ClockTimer } from '../misc.js'

interface PendingTimer {
  id: number
  at: number
  handler: () => void
}

/**
 * Manually advanced `Clock`: `setTimeout` registers a due time against fake
 * time and `advance(ms)` fires every timer that has come due, in (due time,
 * registration order). Handlers scheduled while advancing fire within the
 * same `advance` when their deadline has been reached — enough determinism
 * for timeout tests (R1.3, R1.4).
 */
export class FakeClock implements Clock {
  private currentTime: number
  private readonly timers = new Map<number, PendingTimer>()
  private nextTimerId = 1

  constructor(nowMs = 0) {
    this.currentTime = nowMs
  }

  now(): number {
    return this.currentTime
  }

  setTimeout(handler: () => void, ms: number): ClockTimer {
    const id = this.nextTimerId
    this.nextTimerId += 1
    this.timers.set(id, { id, at: this.currentTime + Math.max(0, ms), handler })
    return {
      cancel: () => {
        this.timers.delete(id)
      },
    }
  }

  clearTimeout(timer: ClockTimer): void {
    timer.cancel()
  }

  /** Move fake time forward by `ms`, firing due timers in order. */
  advance(ms: number): void {
    const target = this.currentTime + Math.max(0, ms)
    for (;;) {
      let due: PendingTimer | undefined
      for (const timer of this.timers.values()) {
        if (timer.at > target) continue
        if (due === undefined || timer.at < due.at || (timer.at === due.at && timer.id < due.id)) {
          due = timer
        }
      }
      if (due === undefined) break
      this.currentTime = Math.max(this.currentTime, due.at)
      this.timers.delete(due.id)
      due.handler()
    }
    this.currentTime = target
  }

  /** Timers registered but not yet fired or cancelled. */
  pendingTimerCount(): number {
    return this.timers.size
  }
}
