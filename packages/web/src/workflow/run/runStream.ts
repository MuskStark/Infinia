// Run event stream (card F3.2; S-10 事件): a run-scoped SSE subscription —
// `GET /api/v1/events?sessionId=<runId>` replays one run's whole log and then
// pushes live frames, which is exactly what the run panel folds (spec: pull
// the run snapshot first, advance by the run.* / approval.* increments after).
//
// The transport is always injected, mirroring the chat stream (stream.tsx):
// production builds the seam from the host bootstrap (the same origin/token
// the Api was created with) and reuses the client's reconnecting consumer;
// tests hand a fake `connect` to the page and no network is touched.
import { useEffect, useRef } from 'react'
import { connectWithRetry } from '@infinia/v2-client'
import type { Event } from '@infinia/v2-protocol'

import { readHostBootstrap } from '../../app/host.js'
import type { SessionStreamSeam } from '../../chat/session/stream.js'

export interface RunStreamConnectOptions {
  baseUrl: string
  token: string
  /** The run id (`r_` prefix) — the stream's `sessionId` query (S-10). */
  sessionId: string
  /** Aborted when the run changes or the page unmounts. */
  signal: AbortSignal
}

/** The replaceable run-stream source; the default is the SSE retry loop. */
export type RunStreamConnect = (options: RunStreamConnectOptions) => AsyncGenerator<Event>

/** Default connect: the client's reconnecting SSE consumer over the seam. */
export function runEventStream(seam: SessionStreamSeam): RunStreamConnect {
  return ({ baseUrl, token, sessionId, signal }) =>
    // `lastEventId: '0'` asks for the run's whole recorded log first: without
    // an offset the stream is live-only, so a run already waiting for an
    // approval would never show its card on entry (ui-workflow E8).
    connectWithRetry({ baseUrl, token, fetchImpl: seam.fetch, sessionId, signal, lastEventId: '0' })
}

/**
 * Subscribes for the lifetime of one run id: reconnects ride the retry loop
 * (its Last-Event-ID carries the last seen seq), and handler identity is
 * irrelevant — the latest callback is read through a ref, so callers can pass
 * a fresh closure every render without reopening the connection.
 */
export function useRunStream(
  runId: string | null,
  connect: RunStreamConnect | undefined,
  onEvent: (event: Event) => void,
): void {
  const handlerRef = useRef(onEvent)
  useEffect(() => {
    handlerRef.current = onEvent
  })

  useEffect(() => {
    if (runId === null) return
    const controller = new AbortController()
    let pump: RunStreamConnect
    let baseUrl = ''
    let token = ''
    if (connect !== undefined) {
      pump = connect
    } else {
      const seam: SessionStreamSeam = {
        ...readHostBootstrap(),
        fetch: (input, init) => window.fetch(input, init),
      }
      pump = runEventStream(seam)
      baseUrl = seam.baseUrl
      token = seam.token
    }
    void (async () => {
      try {
        for await (const event of pump({ baseUrl, token, sessionId: runId, signal: controller.signal })) {
          handlerRef.current(event)
        }
      } catch {
        // Unmount or a dead transport; the retry layer owns reconnection and
        // a final failure after abort is nothing the UI can act on here.
      }
    })()
    return () => {
      controller.abort()
    }
  }, [runId, connect])
}
