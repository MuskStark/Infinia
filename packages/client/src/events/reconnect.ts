import type { Event } from '@infinia/v2-protocol'

import { connectEvents, isAborted, type ConnectEventsOptions } from './transport.js'

// Reconnecting event stream (card F0.4): wraps connectEvents so an ended or
// failed connection is re-established with exponential backoff. Each retry
// carries the seq of the last received event as Last-Event-ID so the server
// replays from the break point. An explicit abort ends the loop for good.

export type ConnectionState = 'connecting' | 'open' | 'reconnecting' | 'closed'

export interface ReconnectHooks {
  onStateChange?(state: ConnectionState): void
  /** Backoff schedule in ms; after the last entry the final value repeats. */
  delaysMs?: number[]
}

const DEFAULT_DELAYS_MS = [500, 1000, 2000, 5000, 10000]

function sleepMs(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    const finish = (cleanup: () => void) => {
      cleanup()
      resolve()
    }
    const timer = setTimeout(() => finish(() => signal?.removeEventListener('abort', onAbort)), ms)
    function onAbort() {
      finish(() => clearTimeout(timer))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export async function* connectWithRetry(
  opts: ConnectEventsOptions,
  hooks: ReconnectHooks = {},
): AsyncGenerator<Event> {
  const delays = hooks.delaysMs ?? DEFAULT_DELAYS_MS
  const onStateChange = hooks.onStateChange
  const current: ConnectEventsOptions = { ...opts }
  let failureIndex = 0

  for (;;) {
    onStateChange?.('connecting')
    let received = false
    try {
      for await (const event of connectEvents(current)) {
        if (!received) {
          received = true
          // A stream that actually delivered data resets the backoff ladder;
          // bare failures (HTTP errors, instantly empty streams) keep stepping.
          failureIndex = 0
          onStateChange?.('open')
        }
        current.lastEventId = String(event.seq)
        yield event
      }
    } catch {
      // Broken connection: fall through to the retry path unless aborted.
    }
    if (isAborted(current.signal)) {
      onStateChange?.('closed')
      return
    }
    onStateChange?.('reconnecting')
    const delay = failureIndex < delays.length ? delays[failureIndex]! : delays[delays.length - 1]!
    await sleepMs(delay, current.signal)
    if (isAborted(current.signal)) {
      onStateChange?.('closed')
      return
    }
    failureIndex += 1
  }
}
