// History hydration on session open (specs/web/SPEC.md R24, R42). The
// app-wide pump (stream.tsx) carries live events only — the server replays
// log history solely on a request that carries `Last-Event-ID` (plan §3.3;
// specs/http S-15 defines no `GET /messages`: history comes from replay).
// When a session page opens and its log has not been replayed to the end,
// this hook opens ONE transient replay request —
// `GET /api/v1/events?sessionId=<id>` with `Last-Event-ID: 0` — folds its
// frames, and ends at the server's replay-end boundary (`: replay-end`,
// specs/http R46): the request is finished then, and browsers allow only ~6
// connections per host, so the tab's single long-lived SSE stays the
// app-wide pump (R42), which keeps the live frames coming.
//
// A session is hydrated when its replay REACHED THE BOUNDARY — not when its
// store happens to hold events. Live frames of a background session and a
// replay cut off by navigation both leave a store with a fragment of the
// history; treating either as hydrated pinned the session to that fragment
// (missing turns, a status stuck mid-turn). A replay that ends without the
// boundary is retried while the page is open, and replayed again on the next
// open. The view store merges both sources by seq (EventLog drops
// duplicates; the fold converges to the seq order), so frames the pump
// delivered in parallel are harmless. The transport is the provider's —
// tests inject a connect that dispatches on `options.sessionId`.
import { useEffect } from 'react'

import { type Event } from '@infinia/v2-client'

import { useSessionStream } from './stream.js'
import {
  ingestEvents,
  markSessionViewHydrated,
  sessionViewIsHydrated,
} from './viewStore.js'

/** The replay owner of each session id with a connection in flight. */
const inFlight = new Map<string, symbol>()

/** Waits before re-requesting a replay that ended before the boundary. */
const RETRY_DELAYS_MS: readonly number[] = [500, 1000, 2000, 5000]

/**
 * How long one replay slice may keep the main thread before it hands it
 * back (paint, input). The replay's frames arrive through microtasks, so
 * without this break a long history was folded in one uninterrupted chain
 * and the page could not be clicked until it ended.
 */
const SLICE_BUDGET_MS = 16

/** Minimum span between two store notifications while a replay runs. */
const FLUSH_INTERVAL_MS = 100

/** Resolves on the next macrotask; the test DOM has no MessageChannel. */
function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof MessageChannel === 'undefined') {
      setTimeout(() => resolve(undefined), 0)
      return
    }
    const channel = new MessageChannel()
    channel.port1.onmessage = () => {
      channel.port1.close()
      resolve(undefined)
    }
    channel.port2.postMessage(null)
  })
}

/**
 * Hydrates the open session's view from the server log: replays until a
 * replay reaches the boundary, then never again for this session.
 * No-op on the new-session page (`null`) and without a stream provider.
 *
 * `revision` (〔2026-12-13 补 · 代码审查〕, S-15 E26/E27) re-arms the replay
 * while the same session stays open: the page bumps it after a
 * truncate-and-resend reset the view store (`resetSessionView`), so the
 * truncated log is replayed from its new start without a navigation.
 */
export function useSessionHistory(sessionId: string | null, revision = 0): void {
  const stream = useSessionStream()
  useEffect(() => {
    if (sessionId === null || stream === null) return
    if (sessionViewIsHydrated(sessionId)) return
    const owner = Symbol(sessionId)
    let disposed = false
    let controller: AbortController | null = null
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    let attempt = 0

    const stillOwns = (): boolean => inFlight.get(sessionId) === owner

    const run = (): void => {
      // Another mounted consumer is already replaying this session; when
      // its replay ends it marks the session or schedules its own retry.
      if (inFlight.has(sessionId)) return
      inFlight.set(sessionId, owner)
      const own = new AbortController()
      controller = own
      void (async () => {
        let reachedBoundary = false
        // Frames fold in slices and the page hears each slice once: one
        // notification per frame was one synchronous page render per frame.
        let pending: Event[] = []
        let sliceStart = performance.now()
        let lastFlush = sliceStart
        const flush = (): void => {
          if (pending.length === 0) return
          // Card U16 (specs/web R108): same consumer-throw isolation as the
          // pump — one bad frame must not end the replay.
          try {
            ingestEvents(pending)
          } catch (error) {
            console.error('[session-history] ingest failed; slice skipped', error)
          }
          pending = []
          lastFlush = performance.now()
        }
        // A replay that stops delivering (the transport stalled, a cut-off
        // connection) must still show what it already brought: while the
        // loop waits for the next frame, one macrotask marker flushes it.
        let awaitingNext = false
        let markerArmed = false
        const armMarker = (): void => {
          if (markerArmed) return
          markerArmed = true
          void yieldToMainThread().then(() => {
            markerArmed = false
            if (awaitingNext && !disposed) flush()
          })
        }
        const iterator = stream.pump({
          baseUrl: stream.seam.baseUrl,
          token: stream.seam.token,
          signal: own.signal,
          sessionId,
          lastEventId: '0',
          stopAfterReplay: true,
          onReplayEnd: () => {
            reachedBoundary = true
          },
        })[Symbol.asyncIterator]()
        try {
          for (;;) {
            awaitingNext = true
            armMarker()
            const next = await iterator.next()
            awaitingNext = false
            if (next.done === true) break
            pending.push(next.value)
            if (own.signal.aborted) break
            const now = performance.now()
            if (now - sliceStart < SLICE_BUDGET_MS) continue
            if (now - lastFlush >= FLUSH_INTERVAL_MS) flush()
            sliceStart = now
            await yieldToMainThread()
          }
        } catch {
          // Unmount or a dead transport; the app-wide pump owns liveness.
        } finally {
          awaitingNext = false
          // The generator ended: tear the request down even if a custom
          // transport did not abort it (not awaited: a generator parked on a
          // promise answers `return` only when that promise settles).
          own.abort()
          void iterator.return?.(undefined)
          // A disposed consumer leaves its slice out: the page switched away,
          // or reset the view for a resend and is about to replay the
          // rewritten log.
          if (!disposed) flush()
          // A newer mount took the session over while this request was
          // ending: it owns the marker, the retry and the hydrated flag.
          if (stillOwns()) {
            inFlight.delete(sessionId)
            if (reachedBoundary) {
              markSessionViewHydrated(sessionId)
            } else if (!disposed) {
              // The replay ended without the boundary (a failed fetch, a
              // server error, an overflow teardown, a stall watchdog abort):
              // the store holds at most a fragment, so the session is NOT
              // hydrated and the replay is scheduled again (specs/web R24).
              // Without this timer a cut-off first replay would pin the
              // session to its fragment — an untitled session renders no
              // transcript at all (specs/web R146) until it is hydrated.
              const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)] ?? RETRY_DELAYS_MS[0]
              attempt += 1
              retryTimer = setTimeout(() => {
                retryTimer = null
                if (!disposed) run()
              }, delay)
            }
          }
        }
      })()
    }

    run()
    return () => {
      disposed = true
      controller?.abort()
      if (retryTimer !== null) clearTimeout(retryTimer)
      if (stillOwns()) inFlight.delete(sessionId)
    }
  }, [sessionId, stream, revision])
}
