import { describe, expect, it } from 'vitest'

import type { UpdateBridge } from '@infinia/v2-agent'
import type { Clock, ClockTimer } from '@infinia/v2-protocol'

import { wireUpdateCheck } from './update-check.js'

/**
 * Update-check scheduler (收尾卡 item 2, S-20 R18): one delayed first check
 * after startup, then every 6 hours — through the injected `Clock`, all
 * timers cancelled on `stop()`. Without a bridge (browser, plain `infinia
 * serve`, S-14 R28) nothing is scheduled at all.
 */

/** Adapts the fake bridge onto the scheduler's `check(): Promise<void>` seam. */
function updatesOf(bridge: UpdateBridge & { checks: number }): { check(): Promise<void> } {
  return {
    async check(): Promise<void> {
      await bridge.check()
    },
  }
}

/** Manual fake clock: captures timers; tests fire them explicitly. */
function fakeClock(): Clock & { fireTimers(): number; pending(): number } {
  const timers = new Set<() => void>()
  return {
    now: () => 0,
    setTimeout(handler: () => void): ClockTimer {
      timers.add(handler)
      return { cancel: () => timers.delete(handler) }
    },
    clearTimeout(timer: ClockTimer): void {
      timer.cancel()
    },
    fireTimers(): number {
      const pending = [...timers]
      timers.clear()
      for (const handler of pending) handler()
      return pending.length
    },
    pending(): number {
      return timers.size
    },
  }
}

function fakeBridge(): UpdateBridge & { checks: number } {
  return {
    checks: 0,
    async check(): Promise<string | null> {
      this.checks += 1
      return null
    },
    async download(): Promise<void> {},
    async install(): Promise<void> {},
  }
}

const INITIAL_DELAY_MS = 30_000
const SIX_HOURS_MS = 6 * 60 * 60 * 1000

describe('wireUpdateCheck', () => {
  it('schedules no timer without a bridge (S-14 R28 degradation)', () => {
    const clock = fakeClock()
    const wiring = wireUpdateCheck({ updates: { check: async () => {} }, clock })
    expect(wiring).toBeNull()
    expect(clock.pending()).toBe(0)
  })

  it('checks once after the startup delay, then every 6 hours', async () => {
    const clock = fakeClock()
    const bridge = fakeBridge()
    const wiring = wireUpdateCheck({
      updates: updatesOf(bridge),
      clock,
      bridge,
    })
    if (wiring === null) throw new Error('expected a wiring with a bridge')
    expect(clock.pending()).toBe(1)

    clock.fireTimers()
    // check() is async; let the promise settle before counting.
    await Promise.resolve()
    await Promise.resolve()
    expect(bridge.checks).toBe(1)
    // The next round is already scheduled.
    expect(clock.pending()).toBe(1)

    clock.fireTimers()
    await Promise.resolve()
    await Promise.resolve()
    expect(bridge.checks).toBe(2)
    wiring.stop()
  })

  it('stop() cancels the pending timer so no further checks run', async () => {
    const clock = fakeClock()
    const bridge = fakeBridge()
    const wiring = wireUpdateCheck({
      updates: updatesOf(bridge),
      clock,
      bridge,
    })
    if (wiring === null) throw new Error('expected a wiring with a bridge')
    wiring.stop()
    expect(clock.pending()).toBe(0)
    clock.fireTimers()
    await Promise.resolve()
    await Promise.resolve()
    expect(bridge.checks).toBe(0)
  })

  it('exposes the production cadence constants (S-20 R18)', async () => {
    // Guards against silently changing the cadence the desktop shell's
    // about-page copy describes (30 s first check, 6 h interval).
    const { UPDATE_CHECK_INITIAL_DELAY_MS, UPDATE_CHECK_INTERVAL_MS } = await import('./update-check.js')
    expect(UPDATE_CHECK_INITIAL_DELAY_MS).toBe(INITIAL_DELAY_MS)
    expect(UPDATE_CHECK_INTERVAL_MS).toBe(SIX_HOURS_MS)
  })
})
