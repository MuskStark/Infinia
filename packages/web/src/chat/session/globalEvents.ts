// Global event tap (card F1.6). The F2.1 SessionStreamProvider pump folds
// every event into per-session view stores, so app-level events
// (`notification.created`, no session of their own) have no consumer yet.
// This hook opens the same global stream — GET /api/v1/events with the
// sessionId param omitted — over the client's reconnecting SSE consumer and
// the injected fetch seam, and hands each event to the caller's handler.
// The transport is replaceable so tests feed a fake pump without network.
import { useEffect, useMemo, useRef } from 'react'
import { captureOwnerStack } from 'react'
import type { Event } from '@infinia/v2-client'

import { readHostBootstrap } from '../../app/host.js'
import { sseEventStream, type EventStreamConnect, type SessionStreamSeam } from './stream.js'

/** The browser seam: the host-bootstrap origin/token over window.fetch — the
 * same default the app composition (src/app/App.tsx browserStreamSeam) uses. */
export function browserGlobalSeam(): SessionStreamSeam {
  return { ...readHostBootstrap(), fetch: (input, init) => window.fetch(input, init) }
}

export interface GlobalEventsOptions {
  /** Overrides the SSE transport (tests inject a fake pump). */
  connect?: EventStreamConnect | undefined
  /** Overrides the browser seam (hosts with other credentials/tests). */
  seam?: SessionStreamSeam | undefined
}

/**
 * Subscribes to the global event stream for the lifetime of the component.
 * `onEvent` may change every render; the connection does not — only the
 * transport/seam identity restarts it.
 */
export function useGlobalEvents(onEvent: (event: Event) => void, options: GlobalEventsOptions = {}): void {
  const handlerRef = useRef(onEvent)
  useEffect(() => {
    handlerRef.current = onEvent
  })

  const seam = useMemo(() => options.seam ?? browserGlobalSeam(), [options.seam])
  const pump = useMemo(() => options.connect ?? sseEventStream(seam), [options.connect, seam])

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      try {
        for await (const event of pump({ baseUrl: seam.baseUrl, token: seam.token, signal: controller.signal })) {
          // Card U16 (specs/web R108): a handler throw closes this generator
          // through the iterator-return protocol; isolate the call so one
          // bad handler cannot end the global tap.
          try {
            handlerRef.current(event)
          } catch (error) {
            console.error('[global-events] handler failed; event skipped', event.seq, event.type, error)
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
}
