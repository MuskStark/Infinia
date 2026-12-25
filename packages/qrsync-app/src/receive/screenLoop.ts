/** The receive loop's pacing (specs/qrsync R14, revision 2026-12-22) and the
 *  preview gate, extracted from ReceiveTab so they are pure and testable with
 *  fake timers. Pacing rule: at most one tick in flight; the next one is
 *  scheduled `max(0, 50 ms − this tick's duration)` after the previous one
 *  FINISHES — ≤ 20 fps, and a slow tick (a noisy frame that costs hundreds of
 *  ms) re-arms immediately instead of piling ticks up on the main thread
 *  (E16d), which is what drove the fans to full speed. */

/** The tick interval: a tick that finishes instantly still waits this long. */
export const SCREEN_TICK_INTERVAL_MS = 50

export interface ScreenLoopHandle {
  /** True until stop() — an in-flight tick still runs to completion. */
  isActive(): boolean
  /** Cancels the pending timer; the current tick, if any, is not interrupted. */
  stop(): void
}

/** Runs `poll` immediately, then keeps re-scheduling it with the pacing rule.
 *  A poll that rejects is contained: the loop keeps receiving (the poll body
 *  handles its own failures; this only guards the loop itself). */
export function startScreenLoop(poll: () => Promise<void>, intervalMs = SCREEN_TICK_INTERVAL_MS): ScreenLoopHandle {
  let active = true
  let timer: ReturnType<typeof setTimeout> | null = null

  const run = async (): Promise<void> => {
    timer = null
    const startedAt = Date.now()
    try {
      await poll()
    } catch {
      // One broken tick must not kill receiving; the next one retries.
    } finally {
      if (active) {
        const spent = Date.now() - startedAt
        timer = setTimeout(() => void run(), Math.max(0, intervalMs - spent))
      }
    }
  }

  void run()
  return {
    isActive: () => active,
    stop: () => {
      active = false
      if (timer !== null) clearTimeout(timer)
      timer = null
    },
  }
}
