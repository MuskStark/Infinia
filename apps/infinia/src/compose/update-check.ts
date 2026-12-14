import type { UpdateBridge, UpdateService } from '@infinia/v2-agent'
import type { Clock } from '@infinia/v2-protocol'

/**
 * Update-check scheduler (收尾卡 item 2, S-20 R18): without it the host-side
 * `UpdateService.check()` (S-14 R29) is only reachable from the desktop
 * shell's own timer — a browser session polling `GET /updates` would never
 * see a check run. The composition root schedules one first check after the
 * startup delay, then one check every interval, all through the injected
 * `Clock` so tests can fire the timers manually; `close()` stops the chain.
 * Without a bridge (browser, plain `infinia serve`, S-14 R28) no timer is
 * scheduled at all — the service degrades to constant idle and `check()`
 * would be a no-op.
 */

/** Delay between startup and the first automatic check (S-20 R18). */
export const UPDATE_CHECK_INITIAL_DELAY_MS = 30_000

/** Interval between two automatic checks (S-20 R18: every 6 hours). */
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

/** What the scheduler needs; `UpdateService` itself satisfies it. */
export interface UpdateCheckDeps {
  check(): Promise<void>
}

export interface UpdateCheckOptions {
  /** The host's update service (`wireLogsUpdates` → `updates`). */
  updates: UpdateCheckDeps
  /** Injectable time; the composition root passes its shared clock. */
  clock: Clock
  /** The desktop bridge; absent = browser degradation, nothing scheduled. */
  bridge?: UpdateBridge | undefined
  /** Overrides for tests; the production defaults are the S-20 R18 cadence. */
  initialDelayMs?: number | undefined
  intervalMs?: number | undefined
}

/** Stops the chain; cancels the pending timer. Safe to call repeatedly. */
export interface UpdateCheckHandle {
  stop(): void
}

export function wireUpdateCheck(options: UpdateCheckOptions): UpdateCheckHandle | null {
  const bridge = options.bridge
  // R28: a bridgeless service stays idle forever; scheduling checks against
  // it would only spin the state machine's no-op path.
  if (bridge === undefined) return null

  const initialDelayMs = options.initialDelayMs ?? UPDATE_CHECK_INITIAL_DELAY_MS
  const intervalMs = options.intervalMs ?? UPDATE_CHECK_INTERVAL_MS
  let stopped = false
  let timer: ReturnType<Clock['setTimeout']> | null = null

  const schedule = (delayMs: number): void => {
    if (stopped) return
    timer = options.clock.setTimeout(() => {
      timer = null
      // The service's own state machine ignores a check while
      // checking/downloading/ready (S-14 R29), so an overlap is harmless.
      void options.updates.check().finally(() => {
        schedule(intervalMs)
      })
    }, delayMs)
  }

  schedule(initialDelayMs)

  return {
    stop(): void {
      stopped = true
      if (timer !== null) {
        options.clock.clearTimeout(timer)
        timer = null
      }
    },
  }
}
