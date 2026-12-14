import { describe, expect, it } from 'vitest'

import { FakeClock } from '@infinia/v2-protocol'

import { RateLimiter, type RateLimitPolicies } from './rate-limiter.js'

/**
 * Rate limiter housekeeping (〔2026-12-13 补 · 代码审查〕): the window map
 * used to keep every key for the life of the process — `signInFailure` keys
 * carry an email, so a stream of distinct addresses and addresses-as-emails
 * grew it without bound. Expired windows are swept lazily.
 */
const POLICIES: RateLimitPolicies = {
  signIn: { limit: 2, windowMs: 60_000 },
  signInFailure: { limit: 5, windowMs: 15 * 60 * 1000 },
}

describe('RateLimiter', () => {
  it('throttles inside a window and frees the key once the window is over', () => {
    const clock = new FakeClock(0)
    const limiter = new RateLimiter(POLICIES, clock)
    expect(limiter.hit('signIn', 'a').allowed).toBe(true)
    expect(limiter.hit('signIn', 'a').allowed).toBe(true)
    const refused = limiter.hit('signIn', 'a')
    expect(refused.allowed).toBe(false)
    expect(refused.retryAfterSec).toBe(60)
    clock.advance(60_000)
    expect(limiter.hit('signIn', 'a').allowed).toBe(true)
  })

  it('drops windows whose window has expired', () => {
    const clock = new FakeClock(0)
    const limiter = new RateLimiter(POLICIES, clock)
    limiter.hit('signIn', 'ip-1')
    limiter.hit('signInFailure', 'ip-1\u0000a@example.com')
    expect(limiter.size()).toBe(2)
    clock.advance(60_000)
    expect(limiter.sweep()).toBe(1) // only the one-minute window is gone
    expect(limiter.size()).toBe(1)
    clock.advance(15 * 60 * 1000)
    expect(limiter.sweep()).toBe(1)
    expect(limiter.size()).toBe(0)
  })

  it('sweeps lazily so the map stays bounded under a stream of distinct keys', () => {
    const clock = new FakeClock(0)
    const limiter = new RateLimiter(POLICIES, clock)
    // Many sources, each failing once per address+email pair.
    for (let round = 0; round < 20; round += 1) {
      for (let index = 0; index < 100; index += 1) {
        limiter.hit('signInFailure', `10.0.${round}.${index} user${index}@example.com`)
      }
      clock.advance(16 * 60 * 1000)
    }
    // 2000 distinct keys were seen; only the last, still-live round remains.
    expect(limiter.size()).toBeLessThanOrEqual(100)
  })

  it('reset clears everything', () => {
    const limiter = new RateLimiter(POLICIES, new FakeClock(0))
    limiter.hit('signIn', 'a')
    limiter.reset()
    expect(limiter.size()).toBe(0)
  })
})
