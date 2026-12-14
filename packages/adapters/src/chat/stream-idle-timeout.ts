import type { Clock, ClockTimer } from '@infinia/v2-protocol'

import { UpstreamError } from './errors.js'

/**
 * R16 stream idle watchdog (2026-12-04 补): an event-interval idle timeout on
 * the `fullStream` iteration — each read of the next part is timed separately
 * and reset on arrival, so this is explicitly not a total-request timeout.
 * The read/abort race is adapted from ZCode
 * `apps/zcode-cli/packages/adapters/src/model/stream-idle-timeout.ts`
 * (Apache-2.0; pinned commit recorded in `third_party/port-manifest.json`);
 * it is rewritten here on the Infinia `Clock` port, the per-attempt linked
 * abort controller contract and the `UpstreamError` classification.
 */

export const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 600_000
export const STREAM_IDLE_TIMEOUT_RETRY_INCREMENT_MS = 30_000

/**
 * R16: idle window for an attempt that already has `failures` earlier failed
 * attempts — the configured base plus 30s per retry. A non-finite configured
 * value falls back to the default; a value `<= 0` disables the watchdog
 * (mirrors the ZCode override semantics).
 */
export function resolveStreamIdleTimeoutMs(configured: number | undefined, failures: number): number {
  const base =
    configured === undefined || !Number.isFinite(configured)
      ? DEFAULT_STREAM_IDLE_TIMEOUT_MS
      : configured
  if (base <= 0) return base
  return base + Math.max(0, Math.floor(failures)) * STREAM_IDLE_TIMEOUT_RETRY_INCREMENT_MS
}

/** Per-attempt abort surface linked to the caller's signal. */
export interface LinkedAbortSignal {
  readonly controller: AbortController
  readonly signal: AbortSignal
  /** Detach the parent listener once the attempt has settled. */
  cleanup(): void
}

/**
 * Abort controller for one attempt: the watchdog aborts it on timeout without
 * touching the caller's signal, while a caller abort propagates in.
 */
export function createLinkedAbortSignal(parentSignal: AbortSignal): LinkedAbortSignal {
  const controller = new AbortController()
  if (parentSignal.aborted) {
    controller.abort(parentSignal.reason)
    return { controller, signal: controller.signal, cleanup: () => {} }
  }
  const abortFromParent = (): void => {
    if (!controller.signal.aborted) controller.abort(parentSignal.reason)
  }
  parentSignal.addEventListener('abort', abortFromParent, { once: true })
  return {
    controller,
    signal: controller.signal,
    cleanup: () => parentSignal.removeEventListener('abort', abortFromParent),
  }
}

/** The losing side of the race, tagged so the winner's error is rethrown as is. */
type Settled<T> = { ok: true; value: IteratorResult<T> } | { ok: false; error: unknown }

/**
 * R16: race one `iterator.next()` against the idle timer and the user signal.
 * On timeout the attempt controller is aborted (unwinding the SDK request) and
 * a retryable `UPSTREAM_PROVIDER_FAILED` ("stalled") is raised — the right
 * existing code for a stream interruption per the S-06 error table
 * (`UPSTREAM_TIMEOUT` belongs to the MCP domain). A caller abort rejects
 * through `userSignal`; it is never converted into a timeout.
 */
export async function readNextWithIdleTimeout<T>(
  iterator: AsyncIterator<T>,
  options: {
    timeoutMs: number
    clock: Clock
    controller: AbortController
    userSignal: AbortSignal
  },
): Promise<IteratorResult<T>> {
  const { timeoutMs, clock, controller, userSignal } = options
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return iterator.next()

  const nextPromise = iterator.next()
  const nextSettled = nextPromise.then(
    (value): Settled<T> => ({ ok: true, value }),
    (error: unknown): Settled<T> => ({ ok: false, error }),
  )
  // The losing read unwinds asynchronously once the attempt controller (or the
  // user signal) aborts; its error must never surface as an unhandled rejection.
  nextPromise.catch(() => {})

  let timer: ClockTimer | undefined
  let removeAbortListener: (() => void) | undefined
  let raceSettled = false
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = clock.setTimeout(() => {
      // A stale tick after this read already finished must do nothing.
      if (raceSettled) return
      raceSettled = true
      const error = new UpstreamError(
        'UPSTREAM_PROVIDER_FAILED',
        `provider stream stalled: no part received for ${timeoutMs}ms (idle timeout)`,
        { retryable: true },
      )
      // Abort without the error as the signal reason: the SDK's own unwinding
      // would otherwise reject one of its internal promises with it after this
      // read has already been abandoned, surfacing as an unhandled rejection.
      controller.abort()
      reject(error)
    }, timeoutMs)
  })
  const abortPromise = new Promise<never>((_, reject) => {
    const rejectOnAbort = (): void => {
      if (raceSettled) return
      raceSettled = true
      reject(userSignal.reason)
    }
    if (userSignal.aborted) {
      rejectOnAbort()
      return
    }
    userSignal.addEventListener('abort', rejectOnAbort, { once: true })
    removeAbortListener = () => userSignal.removeEventListener('abort', rejectOnAbort)
  })
  // If this read is abandoned (the attempt ended by other means) the timer may
  // still fire later; its rejection must not surface as unhandled — the race
  // below observes it whenever this read is still the live one.
  timeoutPromise.catch(() => {})
  abortPromise.catch(() => {})

  try {
    const settled = await Promise.race([nextSettled, timeoutPromise, abortPromise])
    raceSettled = true
    if (settled.ok) return settled.value
    throw settled.error
  } finally {
    if (timer !== undefined) clock.clearTimeout(timer)
    removeAbortListener?.()
  }
}
