import type { Clock, ClockTimer } from '@infinia/v2-protocol'

import type { ToolResult } from '../types.js'

/**
 * Per-call race mechanics for the runner (card 大结果落盘/单调用超时, specs
 * tools/SPEC.md R23〔2026-12-04 补〕): arms the merged call signal (turn
 * cancellation + the tool's declared `timeoutMs`), races the tool's execute
 * against the cancel-grace close-out and the timeout, and cleans up. Split
 * out of `runner.ts` for the 500-line rule. Pure mechanics — no frames, no
 * publication; the runner keeps the pipeline and the frame spelling.
 */

/** How the race settled (the runner maps each kind onto its frames). */
export type CallRaceOutcome =
  | { kind: 'settled'; result: ToolResult }
  | { kind: 'crashed'; error: unknown }
  | { kind: 'cancelled' }
  | { kind: 'timed-out' }

type SettledExecution = { kind: 'settled'; result: ToolResult } | { kind: 'crashed'; error: unknown }

/** Terminal `durationMs` covers only running → terminal (R11/S-02 R9); floor at 0. */
export function elapsed(startedAt: number, endedAt: number): number {
  return Math.max(0, endedAt - startedAt)
}

/** What {@link armCallRace} hands back to the runner. */
export interface CallRace {
  /** The merged per-call signal the tool must receive as `ctx.signal`. */
  signal: AbortSignal
  /** Settles with exactly one outcome; safe to await exactly once. */
  wait(): Promise<CallRaceOutcome>
  /** Detaches listeners and clears both timers; call after `wait`. */
  cleanup(): void
}

export interface CallRaceOptions {
  /** The turn's cancellation signal. */
  baseSignal: AbortSignal
  /** The tool's declared per-call timeout; `undefined` arms none (R23). */
  timeoutMs: number | undefined
  /** Grace before a hung tool closes out CANCELLED after an abort (R11). */
  cancelGraceMs: number
  clock: Clock
  /**
   * Starts the actual execution under the merged signal (the runner builds
   * its `ToolContext` and calls the tool here).
   */
  start: (signal: AbortSignal) => Promise<SettledExecution>
}

/**
 * Arms the cancel/timeout race for one tool call. The call signal aborts on
 * turn cancellation or timeout, whichever comes first; an already-aborted
 * turn signal aborts it immediately. After the turn signal fires, the grace
 * timer closes the race as `cancelled`; after `timeoutMs`, as `timed-out`.
 */
export function armCallRace(options: CallRaceOptions): CallRace {
  const callAbort = new AbortController()
  const abortCall = (): void => callAbort.abort()
  if (options.baseSignal.aborted) abortCall()
  else options.baseSignal.addEventListener('abort', abortCall, { once: true })

  let settleCancelled: ((value: 'cancelled') => void) | undefined
  const cancelledPromise = new Promise<'cancelled'>((resolve) => {
    settleCancelled = resolve
  })
  let graceTimer: ClockTimer | undefined
  const onAbort = (): void => {
    graceTimer = options.clock.setTimeout(() => {
      if (settleCancelled !== undefined) settleCancelled('cancelled')
    }, options.cancelGraceMs)
  }
  options.baseSignal.addEventListener('abort', onAbort, { once: true })

  let settleTimedOut: ((value: 'timed-out') => void) | undefined
  const timedOutPromise = new Promise<'timed-out'>((resolve) => {
    settleTimedOut = resolve
  })
  let timeoutTimer: ClockTimer | undefined
  if (options.timeoutMs !== undefined) {
    timeoutTimer = options.clock.setTimeout(() => {
      abortCall()
      if (settleTimedOut !== undefined) settleTimedOut('timed-out')
    }, options.timeoutMs)
  }

  // `start` maps crashes itself (the runner's execute wrapper), so it never
  // rejects and the race has exactly the three arms below.
  const executed: Promise<CallRaceOutcome> = options.start(callAbort.signal)
  return {
    signal: callAbort.signal,
    wait: () =>
      Promise.race([
        executed,
        cancelledPromise.then((value): CallRaceOutcome => ({ kind: value })),
        timedOutPromise.then((value): CallRaceOutcome => ({ kind: value })),
      ]),
    cleanup: () => {
      options.baseSignal.removeEventListener('abort', onAbort)
      options.baseSignal.removeEventListener('abort', abortCall)
      if (graceTimer !== undefined) options.clock.clearTimeout(graceTimer)
      if (timeoutTimer !== undefined) options.clock.clearTimeout(timeoutTimer)
    },
  }
}
