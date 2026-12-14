import type { Clock, ClockTimer } from '@infinia/v2-protocol'

/**
 * Wall-clock `Clock` over the global timers (plan §2.1: the core receives
 * time through the port; the composition root is the one place allowed to
 * touch the globals).
 */
export function createSystemClock(): Clock {
  return {
    now: () => Date.now(),
    setTimeout(handler: () => void, ms: number): ClockTimer {
      const timer = setTimeout(handler, ms)
      return { cancel: () => clearTimeout(timer) }
    },
    clearTimeout(timer: ClockTimer): void {
      timer.cancel()
    },
  }
}
