import { EventSchema, type Event } from '@infinia/v2-protocol'

import { parseSseStream } from './sse.js'

// Event transport (card F0.4): GET {baseUrl}/api/v1/events over SSE, parse each
// `data` frame with the protocol EventSchema. Frames that fail JSON or schema
// validation are skipped and counted (onInvalid hook) — one bad frame never
// kills the stream. Aborting the signal ends iteration normally.
//
// `stopAfterReplay` (specs/http R46, specs/web R42): the server marks the end
// of the replayed history burst with the `: replay-end` comment and keeps the
// rest of the connection for live frames. A hydration consumer only wants the
// burst: iteration ends at the comment and the request is aborted, because
// browsers cap connections per host and a page may hold only ONE long-lived
// SSE (the app-wide pump). Live frames after the boundary are never delivered.
//
// Stall watchdog (card U16, specs/web R108): a half-open connection — the
// transport died without a FIN/RST reaching this side — delivers no bytes and
// raises NO error, so the retry layer (which only reacts to errors and stream
// ends) would wait forever and the session view freezes mid-turn. The server
// therefore writes heartbeat comments (specs/http R46) and this transport
// treats every frame AND comment as liveness: when nothing arrives for
// `stallTimeoutMs` (default 30s — two missed 15s heartbeats), the request is
// aborted locally, which surfaces as a connection error and lets
// `connectWithRetry` reconnect with `Last-Event-ID`; the server replays the
// gap from the session log. A reconnect after a false-positive stall is
// harmless: frames are deduplicated by seq and nothing new may have happened.

/** The comment line the server writes after the replayed burst (R46). */
export const REPLAY_END_COMMENT = 'replay-end'

/** Default silent-period budget before a connection counts as stalled (R108). */
export const DEFAULT_STALL_TIMEOUT_MS = 30_000

export interface ConnectEventsOptions {
  baseUrl: string
  token: string
  sessionId?: string
  /** Sent as `Last-Event-ID`; the server replays everything after that seq. */
  lastEventId?: string
  /** Abort to end the stream; iteration finishes normally instead of throwing. */
  signal?: AbortSignal
  /**
   * End iteration at the server's `: replay-end` boundary and abort the
   * request (hydration, specs/web R42). Without it the stream runs until the
   * server closes it or the signal aborts.
   */
  stopAfterReplay?: boolean
  /**
   * Called once when the `: replay-end` boundary is reached — the only proof
   * that a `stopAfterReplay` iteration ended because the history is complete
   * and not because the connection stalled or closed early.
   */
  onReplayEnd?: () => void
  /**
   * Liveness budget (R108): abort the request when neither a frame nor a
   * comment (heartbeat) has arrived for this long. `0` disables the watchdog.
   */
  stallTimeoutMs?: number
  /** Injectable fetch for tests; defaults to the global. */
  fetchImpl?: typeof fetch
  /** Called with the raw payload of every frame that fails to parse. */
  onInvalid?: (raw: string) => void
}

export async function* connectEvents(opts: ConnectEventsOptions): AsyncGenerator<Event> {
  const fetchImpl = opts.fetchImpl ?? fetch
  const url = new URL('/api/v1/events', opts.baseUrl)
  if (opts.sessionId !== undefined) url.searchParams.set('sessionId', opts.sessionId)
  const headers: Record<string, string> = { Authorization: `Bearer ${opts.token}` }
  if (opts.lastEventId !== undefined) headers['Last-Event-ID'] = opts.lastEventId

  // The fetch runs on a private signal: it inherits the caller's abort and can
  // additionally be aborted by this generator (the replay boundary) without
  // touching the caller's controller.
  const requestAbort = new AbortController()
  const onExternalAbort = (): void => {
    requestAbort.abort()
  }
  if (opts.signal !== undefined) {
    if (opts.signal.aborted) requestAbort.abort()
    else opts.signal.addEventListener('abort', onExternalAbort, { once: true })
  }
  let atBoundary = false
  // R108 stall watchdog: every parsed message (frame or comment) is liveness.
  const stallTimeoutMs = opts.stallTimeoutMs ?? DEFAULT_STALL_TIMEOUT_MS
  let stallTimer: ReturnType<typeof setTimeout> | undefined
  const clearStallTimer = (): void => {
    if (stallTimer !== undefined) {
      clearTimeout(stallTimer)
      stallTimer = undefined
    }
  }
  const armStallTimer = (): void => {
    if (stallTimeoutMs <= 0) return
    clearStallTimer()
    stallTimer = setTimeout(() => {
      // Only the private controller: the caller's signal stays untouched so
      // the retry layer sees a plain connection failure and reconnects.
      requestAbort.abort()
    }, stallTimeoutMs)
  }
  try {
    let response: Response
    armStallTimer()
    const init: RequestInit = { headers, signal: requestAbort.signal }
    try {
      response = await fetchImpl(url, init)
    } catch (error) {
      if (isAborted(opts.signal)) return
      throw error
    }
    if (!response.ok) throw new Error('events http ' + String(response.status))
    if (response.body === null) throw new Error('events response has no body')

    try {
      // Comments are always surfaced here (R108): heartbeats count as
      // liveness; the replay boundary is matched below; every other comment
      // stays internal — consumers never see comments on this path.
      for await (const message of parseSseStream(response.body, { comments: true })) {
        if (message.comment !== undefined) {
          if (message.comment === REPLAY_END_COMMENT && opts.stopAfterReplay === true) {
            atBoundary = true
            opts.onReplayEnd?.()
            break
          }
          armStallTimer()
          continue
        }
        armStallTimer()
        let raw: unknown
        try {
          raw = JSON.parse(message.data)
        } catch {
          opts.onInvalid?.(message.data)
          continue
        }
        const parsed = EventSchema.safeParse(raw)
        if (!parsed.success) {
          opts.onInvalid?.(message.data)
          continue
        }
        yield parsed.data
      }
    } catch (error) {
      if (isAborted(opts.signal)) return
      throw error
    }
  } finally {
    clearStallTimer()
    if (opts.signal !== undefined) opts.signal.removeEventListener('abort', onExternalAbort)
    // A boundary exit leaves the server still writing: kill the request so the
    // connection slot is freed immediately (R42's connection budget).
    if (atBoundary) requestAbort.abort()
  }
}

/** True only when a signal exists and has fired; isolates the check from TS
 * property narrowing across awaits. */
export function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true
}
