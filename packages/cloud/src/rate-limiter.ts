import type { Clock } from '@infinia/v2-protocol'

import { CloudError } from './errors.js'

/** Tracked keys added between two lazy sweeps. */
export const SWEEP_EVERY_HITS = 64

/** `limit` hits per rolling-free fixed window of `windowMs`. */
export interface RateLimitPolicy {
  limit: number
  windowMs: number
}

export type RateLimitPolicies = Readonly<Record<string, RateLimitPolicy>>

export interface RateLimitVerdict {
  allowed: boolean
  /** Seconds until the window ends; present only when refused. */
  retryAfterSec: number | undefined
}

interface Window {
  startedAt: number
  hits: number
}

/**
 * Fixed-window throttling (specs/account R4, specs/store R24), in memory:
 * the cloud is one process (specs/cli R14). A window starts at the first hit
 * of a key and lasts `windowMs`; the `limit + 1`-th hit inside it is refused
 * with the seconds left, which the host sends as `Retry-After`.
 *
 * Housekeeping (〔2026-12-13 补 · 代码审查〕): keys are never removed by
 * lookup alone, and `signInFailure` keys carry an email, so the map used to
 * grow for the life of the process. `sweep()` drops every window whose
 * policy window has expired; `hit()` runs it lazily whenever
 * `SWEEP_EVERY_HITS` more entries were added since the last sweep, so a
 * stream of distinct keys costs at most that many stale entries.
 */
export class RateLimiter {
  private readonly policies: RateLimitPolicies
  private readonly clock: Clock
  private readonly windows = new Map<string, Window>()
  private lastSweepSize = 0

  constructor(policies: RateLimitPolicies, clock: Clock) {
    this.policies = policies
    this.clock = clock
  }

  /** The verdict for `key` under `policy` without counting a hit. */
  peek(policy: string, key: string): RateLimitVerdict {
    const window = this.windows.get(this.keyOf(policy, key))
    const rule = this.policies[policy]
    if (rule === undefined) return { allowed: true, retryAfterSec: undefined }
    const current = this.currentWindow(window, rule)
    if (current.hits < rule.limit) return { allowed: true, retryAfterSec: undefined }
    return { allowed: false, retryAfterSec: this.secondsLeft(current, rule) }
  }

  /** Counts one hit for `key` under `policy` and says whether it was allowed. */
  hit(policy: string, key: string): RateLimitVerdict {
    const rule = this.policies[policy]
    if (rule === undefined) return { allowed: true, retryAfterSec: undefined }
    const id = this.keyOf(policy, key)
    const window = this.currentWindow(this.windows.get(id), rule)
    window.hits += 1
    this.windows.set(id, window)
    if (this.windows.size - this.lastSweepSize >= SWEEP_EVERY_HITS) this.sweep()
    if (window.hits <= rule.limit) return { allowed: true, retryAfterSec: undefined }
    return { allowed: false, retryAfterSec: this.secondsLeft(window, rule) }
  }

  /** Drops every window — the tests' and the CLI's reset. */
  reset(): void {
    this.windows.clear()
    this.lastSweepSize = 0
  }

  /** Number of tracked windows (tests). */
  size(): number {
    return this.windows.size
  }

  /**
   * Removes every window whose policy window has elapsed; returns how many
   * were dropped. A key whose policy no longer exists is dropped too.
   */
  sweep(): number {
    const now = this.clock.now()
    let dropped = 0
    for (const [id, window] of this.windows) {
      const rule = this.policies[this.policyOf(id)]
      if (rule === undefined || now - window.startedAt >= rule.windowMs) {
        this.windows.delete(id)
        dropped += 1
      }
    }
    this.lastSweepSize = this.windows.size
    return dropped
  }

  private policyOf(id: string): string {
    const separator = id.indexOf('\u0000')
    return separator === -1 ? id : id.slice(0, separator)
  }

  private keyOf(policy: string, key: string): string {
    return `${policy}\u0000${key}`
  }

  private currentWindow(window: Window | undefined, rule: RateLimitPolicy): Window {
    const now = this.clock.now()
    if (window === undefined || now - window.startedAt >= rule.windowMs) return { startedAt: now, hits: 0 }
    return window
  }

  private secondsLeft(window: Window, rule: RateLimitPolicy): number {
    const remaining = window.startedAt + rule.windowMs - this.clock.now()
    return Math.max(1, Math.ceil(remaining / 1000))
  }
}

/** The policies of specs/account R4 and specs/store R24, keyed by route group. */
export const CLOUD_RATE_POLICIES: RateLimitPolicies = {
  /** `POST /auth/sign-in` per source address. */
  signIn: { limit: 30, windowMs: 15 * 60 * 1000 },
  /** Failed sign-ins per (source address, email). */
  signInFailure: { limit: 5, windowMs: 15 * 60 * 1000 },
  /** Sign-up, verification and reset requests per source address. */
  accountMail: { limit: 10, windowMs: 60 * 60 * 1000 },
  /** The token endpoint per source address. */
  token: { limit: 120, windowMs: 60 * 1000 },
  /** The catalog and the downloads per source address. */
  storeRead: { limit: 600, windowMs: 60 * 1000 },
  /** `POST /oauth/authorize` per source address. */
  authorize: { limit: 30, windowMs: 60 * 1000 },
}

/**
 * The `RATE_LIMITED` refusal for a refusing verdict (with its `Retry-After`);
 * `null` when the verdict allows. Kept here so every service raises the
 * identical error.
 */
export function throttleOf(verdict: RateLimitVerdict): CloudError | null {
  if (verdict.allowed) return null
  return new CloudError('RATE_LIMITED', 'rate limit exceeded', { retryAfterSec: verdict.retryAfterSec ?? 1 })
}
