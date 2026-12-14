import type { Clock, ClockTimer } from '@infinia/v2-protocol'

/**
 * Turn wall-clock guard (S-01 R10) with the question-wait freeze (builtin.md
 * §ask-user 〔2026-12-03 补〕, S-15 R36〔2026-12-03 补〕): the ceiling is armed
 * per turn; while a question parks the turn the guard freezes — waiting for a
 * user is not model time — and the budget frozen at pause time resumes when
 * the parking call settles (`tool.call.completed` / `tool.call.failed`). The
 * question itself is bounded by the broker's own `questionTimeoutMs`, so a
 * 30-minute question works under the default 60-minute wall clock
 * (R10〔2026-12-04 改〕, raised from 15 minutes).
 */
export class WallClockGuard {
  private readonly clock: Clock
  private readonly onLimit: () => void
  private timer: ClockTimer | null = null
  /** Absolute fake-time instant the armed timer fires at. */
  private deadlineAtMs = 0
  /** Non-null while frozen: the unexpired budget left at pause time. */
  private frozenRemainingMs: number | null = null
  /** Set when the ceiling fired; cleared by the next `arm` (per turn). */
  private trippedFlag = false

  constructor(options: { clock: Clock; onLimit: () => void }) {
    this.clock = options.clock
    this.onLimit = options.onLimit
  }

  /** Whether the ceiling fired since the last `arm` (R10 limit reached). */
  get tripped(): boolean {
    return this.trippedFlag
  }

  /** Whether the guard is currently frozen by a pending question. */
  get frozen(): boolean {
    return this.frozenRemainingMs !== null
  }

  /** Arms (or re-arms) the ceiling at `ms` from now; drops any freeze. */
  arm(ms: number): void {
    this.stop()
    this.frozenRemainingMs = null
    this.trippedFlag = false
    this.deadlineAtMs = this.clock.now() + ms
    this.timer = this.clock.setTimeout(this.fire, ms)
  }

  /** Freeze: stop the timer and remember the budget left at this instant. */
  pause(): void {
    if (this.timer === null) return
    this.clock.clearTimeout(this.timer)
    this.timer = null
    this.frozenRemainingMs = Math.max(0, this.deadlineAtMs - this.clock.now())
  }

  /**
   * Thaw: re-arm exactly the budget frozen at pause time (not recomputed at
   * resume time — the wait must not eat into the turn's budget). A frozen
   * zero budget trips the limit on the next clock step.
   */
  resume(): void {
    const remaining = this.frozenRemainingMs
    if (remaining === null || this.timer !== null) return
    this.frozenRemainingMs = null
    this.deadlineAtMs = this.clock.now() + remaining
    this.timer = this.clock.setTimeout(this.fire, remaining)
  }

  /** Disarm for the turn's end; a pending freeze is dropped with it. */
  stop(): void {
    if (this.timer !== null) {
      this.clock.clearTimeout(this.timer)
      this.timer = null
    }
    this.frozenRemainingMs = null
  }

  /** Timer callback on every arming path: flag the trip, then notify. */
  private readonly fire = (): void => {
    this.trippedFlag = true
    this.onLimit()
  }
}
