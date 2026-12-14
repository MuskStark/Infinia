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

import { useSessionStream } from './stream.js'
import {
  ingestEvent,
  markSessionViewHydrated,
  sessionViewIsHydrated,
} from './viewStore.js'

/** The replay owner of each session id with a connection in flight. */
const inFlight = new Map<string, symbol>()

/** Waits before re-requesting a replay that ended before the boundary. */
const RETRY_DELAYS_MS: readonly number[] = [500, 1000, 2000, 5000]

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
        try {
          for await (const event of stream.pump({
            baseUrl: stream.seam.baseUrl,
            token: stream.seam.token,
            signal: own.signal,
            sessionId,
            lastEventId: '0',
            stopAfterReplay: true,
            onReplayEnd: () => {
              reachedBoundary = true
            },
          })) {
            // Card U16 (specs/web R108): same consumer-throw isolation as the
            // pump — one bad frame must not end the replay.
            try {
              ingestEvent(event)
            } catch (error) {
              console.error('[session-history] ingest failed; event skipped', event.seq, event.type, error)
            }
          }
        } catch {
          // Unmount or a dead transport; the app-wide pump owns liveness.
        } finally {
          // The generator ended: tear the request down even if a custom
          // transport did not abort it.
          own.abort()
          // A newer mount took the session over while this request was
          // ending: it owns the marker, the retry and the hydrated flag.
          if (stillOwns()) {
            inFlight.delete(sessionId)
            if (reachedBoundary) {
              markSessionViewHydrated(sessionId)
            } else if (!disposed) {
              const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)] ?? RETRY_DELAYS_MS[0]
              attempt += 1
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
