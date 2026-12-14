import type { ChatEvent, ChatFinishReason, Clock } from '@infinia/v2-protocol'

import { UpstreamError } from './errors.js'

/**
 * Retry with exponential backoff (S-06 R6, R17 修订): only idempotent failures
 * (`retryable: true`) that occurred before visible output was committed,
 * capped at `maxAttempts` attempts; an empty `stop` completion is retried once
 * (R18). Clock and jitter are injectable for fake-timer tests.
 */

/** R18: thrown by an attempt that finished `stop` with no committed output. */
export class EmptyCompletionError extends Error {
  readonly finishReason: ChatFinishReason

  constructor(finishReason: ChatFinishReason) {
    super('provider completed without any output (empty completion)')
    this.name = 'EmptyCompletionError'
    this.finishReason = finishReason
  }
}

export interface RetryOptions {
  /** Total attempts including the first; default 3 (2 backoffs). */
  readonly maxAttempts: number
  readonly baseDelayMs: number
  readonly maxDelayMs: number
}

export const DEFAULT_RETRY_OPTIONS: RetryOptions = {
  maxAttempts: 3,
  baseDelayMs: 500,
  maxDelayMs: 30_000,
}

/** Real-time clock backed by the globals (adapters may use node/web APIs). */
export const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout(handler, ms) {
    const timer = setTimeout(handler, ms)
    return { cancel: () => clearTimeout(timer) }
  },
  clearTimeout(timer) {
    timer.cancel()
  },
}

/** Deterministic LCG jitter in `[0, 1)`; the seed is injectable for tests. */
export function createSeededJitter(seed = 0x2f6e2b1): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state / 0x1_0000_0000
  }
}

function sleep(clock: Clock, ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = (): void => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }
    const onAbort = (): void => {
      clock.clearTimeout(timer)
      finish()
    }
    const timer = clock.setTimeout(finish, ms)
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** Backoff delay for the `failures`-th failure, with ±20% jitter (S-06 R6). */
export function backoffDelay(
  options: RetryOptions,
  failures: number,
  jitter: number,
  retryAfterMs: number | undefined,
): number {
  const base = Math.min(options.maxDelayMs, options.baseDelayMs * 2 ** (failures - 1))
  const withJitter = base * (1 + jitter * 0.4 - 0.2)
  const floor = retryAfterMs !== undefined ? Math.max(withJitter, retryAfterMs) : withJitter
  return Math.min(options.maxDelayMs, Math.max(0, Math.floor(floor)))
}

/**
 * Drive `start()` up to `options.maxAttempts` times. An attempt that throws a
 * retryable `UpstreamError` before visible output was committed (R17: prelude
 * events are staged by the attempt and never reach this loop) is retried after
 * backoff; anything else propagates. The iterable itself re-yields attempt
 * events verbatim.
 */
export async function* streamWithRetry(
  start: () => Promise<AsyncIterable<ChatEvent>>,
  options: RetryOptions,
  clock: Clock,
  jitter: () => number,
  signal: AbortSignal,
): AsyncGenerator<ChatEvent, void, void> {
  let failures = 0
  let emptyCompletions = 0
  for (;;) {
    let source: AsyncIterable<ChatEvent>
    try {
      source = await start()
    } catch (error) {
      // Failure before any event could exist: same retry rules as below (R6/R17).
      const upstream = error instanceof UpstreamError ? error : null
      const canRetry =
        upstream !== null &&
        upstream.retryable &&
        upstream.committed !== true &&
        failures + 1 < options.maxAttempts &&
        !signal.aborted
      if (!canRetry) throw error
      failures += 1
      if (signal.aborted) return
      await sleep(clock, backoffDelay(options, failures, jitter(), upstream.retryAfterMs), signal)
      if (signal.aborted) return
      continue
    }
    let yielded = false
    try {
      for await (const event of source) {
        if (signal.aborted) return
        yielded = true
        yield event
      }
      return
    } catch (error) {
      if (error instanceof EmptyCompletionError) {
        // R18: one automatic retry on the shared backoff/attempts budget; a
        // second empty completion ends the turn with the same `finish stop`
        // the stream itself would have emitted (no error, no staged events).
        const canRetry = emptyCompletions < 1 && failures + 1 < options.maxAttempts && !signal.aborted
        if (!canRetry) {
          yield { type: 'finish', reason: error.finishReason }
          return
        }
        emptyCompletions += 1
        failures += 1
        if (signal.aborted) return
        await sleep(clock, backoffDelay(options, failures, jitter(), undefined), signal)
        if (signal.aborted) return
        continue
      }
      const upstream = error instanceof UpstreamError ? error : null
      const canRetry =
        upstream !== null &&
        upstream.retryable &&
        upstream.committed !== true &&
        !yielded &&
        failures + 1 < options.maxAttempts &&
        !signal.aborted
      if (!canRetry) throw error
      failures += 1
      if (signal.aborted) return
      await sleep(clock, backoffDelay(options, failures, jitter(), upstream.retryAfterMs), signal)
      if (signal.aborted) return
    }
  }
}
