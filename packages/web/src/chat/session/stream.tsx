// Event stream pump (card F2.1). One SSE connection for the whole app is
// opened while any provider is mounted; every event is routed to its
// session's view store via ingestEvent. The transport is always injected:
// the seam carries the fetch/baseUrl/token triple (the same values the Api
// was built with), and `connect` is replaceable so tests feed a fake stream
// without any network. The per-session history replay (specs/web R24/R42,
// hydrate.ts) rides the same transport with sessionId + Last-Event-ID set
// and `stopAfterReplay`: it is a transient request closed at the server's
// replay boundary, never a second long-lived SSE (browser connection budget).
import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react'
import { connectEvents, connectWithRetry, type ConnectionState, type Event } from '@infinia/v2-client'

import { ingestEvent } from './viewStore.js'
import { useConnectionStatusStore } from './connectionStatusStore.js'

/** Where and how to reach the server — injected, never a global fetch. */
export interface SessionStreamSeam {
  baseUrl: string
  token: string
  fetch: typeof fetch
}

export interface EventStreamConnectOptions {
  baseUrl: string
  token: string
  /** Aborted when the provider unmounts; ends the stream for good. */
  signal: AbortSignal
  /** Set by the per-session history replay; omitted on the app-wide pump. */
  sessionId?: string | undefined
  /** Sent as `Last-Event-ID`; `'0'` replays the whole session log (§3.3). */
  lastEventId?: string | undefined
  /**
   * History replay (specs/web R42): end the generator at the server's
   * replay-end boundary and abort the request — the replay connection is
   * transient; live frames keep arriving through the app-wide pump.
   */
  stopAfterReplay?: boolean | undefined
  /** Called when a `stopAfterReplay` stream reaches the replay boundary. */
  onReplayEnd?: (() => void) | undefined
}

/** The replaceable stream source; the default is the client's SSE retry loop. */
export type EventStreamConnect = (options: EventStreamConnectOptions) => AsyncGenerator<Event>

/**
 * Default connect over the seam's fetch: the app-wide pump is the client's
 * reconnecting SSE consumer; a replay request (`stopAfterReplay`) is ONE
 * one-shot `connectEvents` — no retry loop, because the generator is meant
 * to end at the boundary instead of reconnecting. `reportState` turns on the
 * connection-status reporting (R144): only the provider's app-wide pump
 * turns it on — a second loop (the notification tap in globalEvents.ts) must
 * not write the same store, or the banner flaps on one loop's private
 * failure while the other connection is perfectly fine.
 */
export function sseEventStream(seam: SessionStreamSeam, reportState = false): EventStreamConnect {
  return ({ baseUrl, token, signal, sessionId, lastEventId, stopAfterReplay, onReplayEnd }) => {
    if (stopAfterReplay === true) {
      return connectEvents({
        baseUrl,
        token,
        fetchImpl: seam.fetch,
        signal,
        stopAfterReplay: true,
        ...(onReplayEnd === undefined ? {} : { onReplayEnd }),
        ...(sessionId !== undefined ? { sessionId } : {}),
        ...(lastEventId !== undefined ? { lastEventId } : {}),
      })
    }
    return connectWithRetry(
      {
        baseUrl,
        token,
        fetchImpl: seam.fetch,
        signal,
        ...(sessionId !== undefined ? { sessionId } : {}),
        ...(lastEventId !== undefined ? { lastEventId } : {}),
      },
      // 〔2026-12-13 补 · 代码审查〕: the pump's connection state feeds the
      // app-wide store the live banner reads (connectionStatusStore.ts) —
      // without it a dropped connection left streaming messages stuck
      // mid-sentence with no user-visible hint.
      ...(reportState
        ? [
            {
              onStateChange: (state: ConnectionState): void => {
                useConnectionStatusStore.getState().set(state)
              },
            },
          ]
        : []),
    )
  }
}

export interface SessionStreamProviderProps {
  seam: SessionStreamSeam
  /** Overrides the SSE transport (tests inject a fake). */
  connect?: EventStreamConnect | undefined
  children: ReactNode
}

/** What the provider exposes to the page layer: the seam and the resolved pump. */
export interface SessionStream {
  seam: SessionStreamSeam
  pump: EventStreamConnect
}

const StreamContext = createContext<SessionStream | null>(null)

/** The stream the enclosing provider owns; `null` without a provider (bare
 * previews) — consumers of it must tolerate that. */
export function useSessionStream(): SessionStream | null {
  return useContext(StreamContext)
}

/**
 * Mounts the app-wide event pump. Exposes the seam and the pump through
 * context (the per-session history replay in hydrate.ts reuses the same
 * transport) — consumers read the folded views from useSessionView — and
 * exists so the connection lives and dies with the provider tree.
 */
export function SessionStreamProvider({ seam, connect, children }: SessionStreamProviderProps) {
  const pump = useMemo(() => connect ?? sseEventStream(seam, true), [connect, seam])
  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      try {
        for await (const event of pump({ baseUrl: seam.baseUrl, token: seam.token, signal: controller.signal })) {
          // Card U16 (specs/web R108): a consumer throw closes the pump
          // generator through the iterator-return protocol — the retry
          // layer's own catch never sees it — so ONE bad ingest would stop
          // the app-wide pump for good. Report and keep pumping.
          try {
            ingestEvent(event)
          } catch (error) {
            console.error('[session-stream] ingest failed; event skipped', event.seq, event.type, error)
          }
        }
      } catch {
        // Unmount or a dead transport; the retry layer owns reconnection and
        // a final failure after abort is nothing the UI can act on here.
      }
    })()
    return () => {
      controller.abort()
    }
  }, [pump, seam])
  const stream = useMemo<SessionStream>(() => ({ seam, pump }), [seam, pump])
  return <StreamContext.Provider value={stream}>{children}</StreamContext.Provider>
}
