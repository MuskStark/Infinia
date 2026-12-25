import { afterEach, describe, expect, it, vi } from 'vitest'
import { SCREEN_TICK_INTERVAL_MS, startScreenLoop } from './screenLoop.js'

/** The screen loop's pacing (specs/qrsync R14, revision 2026-12-22): at most
 *  one poll in flight, the next scheduled `max(0, 50 ms − tick)` after the
 *  previous finished (E16d). */

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = (): void => {}
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('startScreenLoop (R14 pacing, E16d)', () => {
  it('runs the first tick immediately and never two at once', async () => {
    vi.useFakeTimers()
    const first = deferred()
    const polls = vi.fn(() => first.promise)
    const loop = startScreenLoop(polls)
    await vi.advanceTimersByTimeAsync(0)
    expect(polls).toHaveBeenCalledTimes(1)
    // An hour of waiting cannot start a second tick while one is in flight.
    await vi.advanceTimersByTimeAsync(3_600_000)
    expect(polls).toHaveBeenCalledTimes(1)
    first.resolve()
    await vi.advanceTimersByTimeAsync(0)
    expect(polls).toHaveBeenCalledTimes(2)
    loop.stop()
  })

  it('a 400 ms tick re-arms immediately — the interval clamps to 0 (E16d)', async () => {
    vi.useFakeTimers()
    const tick = deferred()
    const polls = vi.fn(() => tick.promise)
    const loop = startScreenLoop(polls)
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(400) // the tick itself runs 400 ms
    expect(polls).toHaveBeenCalledTimes(1)
    tick.resolve()
    await vi.advanceTimersByTimeAsync(0) // spent 400 → max(0, 50 − 400) = 0
    expect(polls).toHaveBeenCalledTimes(2)
    loop.stop()
  })

  it('a fast tick waits out the remainder of the 50 ms interval (≤ 20 fps)', async () => {
    vi.useFakeTimers()
    const tick = deferred()
    const polls = vi.fn(() => tick.promise)
    const loop = startScreenLoop(polls)
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(10) // the tick itself took 10 ms
    tick.resolve()
    await vi.advanceTimersByTimeAsync(SCREEN_TICK_INTERVAL_MS - 10 - 1)
    expect(polls).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(polls).toHaveBeenCalledTimes(2)
    loop.stop()
  })

  it('stop() cancels the pending tick and reports inactive', async () => {
    vi.useFakeTimers()
    const tick = deferred()
    const polls = vi.fn(() => tick.promise)
    const loop = startScreenLoop(polls)
    await vi.advanceTimersByTimeAsync(0)
    expect(loop.isActive()).toBe(true)
    loop.stop()
    expect(loop.isActive()).toBe(false)
    tick.resolve()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(polls).toHaveBeenCalledTimes(1)
  })

  it('a rejected tick does not kill the loop — the next one retries', async () => {
    vi.useFakeTimers()
    let calls = 0
    const polls = vi.fn((): Promise<void> => {
      calls += 1
      return calls === 1 ? Promise.reject(new Error('boom')) : Promise.resolve()
    })
    const loop = startScreenLoop(polls)
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(SCREEN_TICK_INTERVAL_MS)
    expect(polls).toHaveBeenCalledTimes(2)
    expect(loop.isActive()).toBe(true)
    loop.stop()
  })
})
