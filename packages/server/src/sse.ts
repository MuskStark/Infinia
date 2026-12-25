/// <reference types="node" />

import type { Event } from '@infinia/v2-protocol'
import type { FastifyInstance } from 'fastify'
import type { ServerResponse } from 'node:http'

import { sendError } from './errors.js'

/**
 * `GET /api/v1/events` — the single SSE channel (plan §3.3): one frame per
 * protocol event,
 *
 * ```
 * id: <seq>
 * event: <type>
 * data: {"seq":12,"ts":"…","sessionId":"s_…","turnId":"t_…","type":"…","payload":{…}}
 * ```
 *
 * `?sessionId=<id>` subscribes to one session; without it the stream carries
 * every session. A `Last-Event-ID` header reconnects: the injected
 * `replay(sessionId, afterSeq)` supplies the log history above `afterSeq`,
 * which is written before the live stream resumes (duplicates that surface
 * while the log is read are dropped). The end of that initial burst is
 * marked with the `: replay-end` comment (specs/http R46): a hydration
 * consumer folds the replayed frames and then closes the connection —
 * browsers cap connections per host, so a page may hold only ONE long-lived
 * SSE (the app-wide pump; specs/web R42) — while everything after the
 * comment keeps flowing for consumers that stay. Idle streams get heartbeat
 * comments, and disconnecting unsubscribes and stops the heartbeat.
 *
 * Backpressure (specs/http R46, 〔2026-12-13 补 · 代码审查〕): a false return
 * from `write()` pauses the stream until `drain`; frames offered meanwhile
 * queue up to `maxPausedBytes` per connection, and a client that stays
 * unread past that has its connection destroyed (it reconnects with
 * `Last-Event-ID`) instead of buffering without bound. When the injected
 * `replayTruncated` reports that the replay could not be complete, the
 * `: replay-truncated` comment follows `: replay-end`. A live merge that
 * overflowed while the log was being read ends the stream WITHOUT
 * `: replay-end` (specs/web R24: the boundary is the client's proof of a
 * complete history) so the client replays the gap instead of pinning a hole.
 */

export type EventReplay = (
  sessionId: string | null,
  afterSeq: number,
) => Promise<readonly Event[]>

export type EventReplayTruncated = (sessionId: string | null, afterSeq: number) => boolean

export type EventSubscribe = (handler: (event: Event) => void) => () => void

export const DEFAULT_HEARTBEAT_MS = 15_000

/**
 * Queued characters one connection may hold while its socket applies
 * backpressure (specs/http R46). Roughly 8 MiB of UTF-16 string per stalled
 * client at most; past it the connection is destroyed.
 */
export const DEFAULT_MAX_PAUSED_BYTES = 4 * 1024 * 1024

export interface EventRouteOptions {
  replay: EventReplay
  subscribe: EventSubscribe
  /** True when a replay from `afterSeq` cannot be complete (a bounded log). */
  replayTruncated?: EventReplayTruncated
  heartbeatMs?: number
  /** Queue bound per connection; the default is `DEFAULT_MAX_PAUSED_BYTES`. */
  maxPausedBytes?: number
}

/** Serializes one protocol event as an SSE frame (§3.3). */
export function serializeEventFrame(event: Event): string {
  return `id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`
}

/** Serializes an SSE comment frame used as heartbeat. */
export function serializeHeartbeat(): string {
  return ': heartbeat\n\n'
}

/** The comment that marks the end of the replayed burst (specs/http R46). */
export const REPLAY_END_MARKER = 'replay-end'

/** The comment that marks a replay whose history is no longer complete. */
export const REPLAY_TRUNCATED_MARKER = 'replay-truncated'

/** Serializes the replay-end comment written after the replayed frames. */
export function serializeReplayEnd(): string {
  return `: ${REPLAY_END_MARKER}\n\n`
}

/** Serializes the comment written when the replay could not be complete. */
export function serializeReplayTruncated(): string {
  return `: ${REPLAY_TRUNCATED_MARKER}\n\n`
}

interface QueryShape {
  sessionId?: string | string[]
}

const SEQ_PATTERN = /^\d+$/

/** Parses the `Last-Event-ID` header; absent or malformed values are ignored. */
function parseLastEventId(header: string | string[] | undefined): number | undefined {
  const raw = Array.isArray(header) ? header[0] : header
  if (raw === undefined || !SEQ_PATTERN.test(raw)) return undefined
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 0) return undefined
  return value
}

function firstQueryValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

function eventIdentity(event: Event): string {
  return `${event.sessionId}:${event.seq}`
}

/**
 * Bounded frame writer for one hijacked SSE response. Every live frame goes
 * through `offer`: written straight away while the socket accepts data,
 * queued once `write()` returned false, resumed on `drain`. The queue is
 * bounded — an unread client that overflows it is torn down through
 * `onOverflow`, so a slow reader costs at most `maxPausedBytes` and the bus
 * subscriber is released.
 */
export class SseFrameWriter {
  readonly #raw: ServerResponse
  readonly #maxPausedChars: number
  readonly #onOverflow: () => void
  readonly #queue: string[] = []
  #queuedChars = 0
  #closed = false
  #waitingDrain = false

  constructor(raw: ServerResponse, maxPausedChars: number, onOverflow: () => void) {
    this.#raw = raw
    this.#maxPausedChars = maxPausedChars
    this.#onOverflow = onOverflow
  }

  get closed(): boolean {
    return this.#closed
  }

  /** Characters queued while the socket is applying backpressure. */
  get queuedChars(): number {
    return this.#queuedChars
  }

  /**
   * Queues one frame; `false` when it was dropped because the connection is
   * gone or the queue is full (in which case the connection is torn down).
   */
  offer(frame: string): boolean {
    if (this.#closed) return false
    if (this.#queuedChars + frame.length > this.#maxPausedChars) {
      this.#overflow()
      return false
    }
    this.#queue.push(frame)
    this.#queuedChars += frame.length
    this.#send()
    return true
  }

  /**
   * Writes one frame of the initial replay burst and waits for `drain` when
   * the socket applies backpressure. `false` once the connection is gone (the
   * frame alone exceeds the per-connection budget).
   */
  async writeBurst(frame: string): Promise<boolean> {
    if (this.#closed) return false
    if (this.#queuedChars + frame.length > this.#maxPausedChars) {
      this.#overflow()
      return false
    }
    this.#queue.push(frame)
    this.#queuedChars += frame.length
    this.#send()
    while (this.#waitingDrain && !this.#closed) {
      // A destroyed socket never emits `drain`; `close` ends the wait so the
      // handler can return and release its subscriber.
      await new Promise<void>((resolve) => {
        const done = (): void => {
          this.#raw.off('drain', done)
          this.#raw.off('close', done)
          resolve()
        }
        this.#raw.once('drain', done)
        this.#raw.once('close', done)
      })
    }
    return !this.#closed
  }

  /** Whether more frames may still be accepted (not closed and not full). */
  hasRoom(frame: string): boolean {
    return !this.#closed && this.#queuedChars + frame.length <= this.#maxPausedChars
  }

  /** Releases the subscriber side: no further frame is written. */
  close(): void {
    this.#teardown()
  }

  #send(): void {
    if (this.#waitingDrain || this.#closed) return
    while (this.#queue.length > 0) {
      const frame = this.#queue[0]
      // Handed to the socket: it no longer counts against the bound, whether
      // or not the socket asked to wait.
      this.#shift()
      if (!this.#raw.write(frame)) {
        this.#waitingDrain = true
        this.#raw.once('drain', this.#onDrain)
        return
      }
    }
  }

  readonly #onDrain = (): void => {
    this.#waitingDrain = false
    this.#send()
  }

  #shift(): void {
    const frame = this.#queue.shift()
    if (frame !== undefined) this.#queuedChars -= frame.length
  }

  #overflow(): void {
    this.#teardown()
    this.#onOverflow()
  }

  #teardown(): void {
    if (this.#closed) return
    this.#closed = true
    this.#queue.length = 0
    this.#queuedChars = 0
    if (this.#waitingDrain) this.#raw.removeListener('drain', this.#onDrain)
    this.#waitingDrain = false
  }
}

export function registerEventRoutes(app: FastifyInstance, options: EventRouteOptions): void {
  const heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS
  const maxPausedChars = options.maxPausedBytes ?? DEFAULT_MAX_PAUSED_BYTES

  app.get('/api/v1/events', async (request, reply) => {
    const query = request.query as QueryShape
    const sessionId = firstQueryValue(query.sessionId) ?? null
    const lastEventId = parseLastEventId(request.headers['last-event-id'])

    // Subscribe before replaying so events published while the log is read
    // buffer here and are merged after the history, with duplicates dropped.
    // Session streams filter the global live feed down to `?sessionId=`. The
    // buffer is bounded by the same budget as the writer's queue.
    const pending: Event[] = []
    let pendingChars = 0
    let droppedLive = false
    let bursting = true
    let writer: SseFrameWriter | null = null
    let unsubscribed = false
    const unsubscribeLive = (): void => {
      if (unsubscribed) return
      unsubscribed = true
      unsubscribe()
    }
    const frameOf = (event: Event): string => serializeEventFrame(event)
    const unsubscribe = options.subscribe((event) => {
      if (unsubscribed) return
      if (sessionId !== null && event.sessionId !== sessionId) return
      if (bursting) {
        pendingChars += frameOf(event).length
        if (pendingChars > maxPausedChars) {
          droppedLive = true
          return
        }
        pending.push(event)
        return
      }
      writer?.offer(frameOf(event))
    })

    let history: readonly Event[]
    try {
      history = lastEventId === undefined ? [] : await options.replay(sessionId, lastEventId)
    } catch (error) {
      // Headers are not sent yet: answer with the regular error envelope.
      unsubscribeLive()
      sendError(reply, error)
      return
    }

    reply.hijack()
    const raw = reply.raw
    raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    })

    let heartbeat: NodeJS.Timeout | null = null
    let tornDown = false
    const teardown = (destroy: boolean): void => {
      if (tornDown) return
      tornDown = true
      if (heartbeat !== null) clearInterval(heartbeat)
      unsubscribeLive()
      writer?.close()
      if (destroy) raw.destroy()
      else raw.end()
    }
    // An unread client that overflowed its queue is disconnected: its
    // subscriber is released and the socket closed so it can reconnect.
    writer = new SseFrameWriter(raw, maxPausedChars, () => teardown(true))

    // `close` on the request and on the response covers client disconnects in
    // real sockets, from the first replayed frame on: a client that goes away
    // during the burst must release its subscriber too. Under
    // `fastify.inject()` aborting the request signal emits it on the request.
    request.raw.on('close', () => teardown(false))
    reply.raw.on('close', () => teardown(false))

    const seen = new Set<string>()
    let alive = true
    for (const event of history) {
      seen.add(eventIdentity(event))
      alive = await writer.writeBurst(serializeEventFrame(event))
      if (!alive) return
    }
    for (const event of pending.splice(0, pending.length)) {
      if (seen.has(eventIdentity(event))) continue
      alive = await writer.writeBurst(serializeEventFrame(event))
      if (!alive) return
    }
    // A live merge that overflowed its budget (droppedLive) discarded frames
    // in the MIDDLE of the history: the boundary must NOT be claimed, because
    // replay-end is the client's only proof of a complete burst (specs/web
    // R24) and a hydrated consumer never replays again — the hole would be
    // pinned forever. The stream ends gracefully after what was already
    // written (never a destroy, which would discard the flushed burst), so
    // the client ends without the boundary and replays the whole log again
    // (specs/http R46's "reconnects with Last-Event-ID" contract).
    bursting = false
    if (droppedLive) {
      teardown(false)
      return
    }

    // R46: after the replayed frames (and the events that buffered while the
    // log was read), mark the end of the burst so a hydration consumer can
    // close this connection and fall back to the app-wide pump.
    if (lastEventId !== undefined) {
      alive = await writer.writeBurst(serializeReplayEnd())
      if (!alive) return
      if (options.replayTruncated?.(sessionId, lastEventId) === true) {
        alive = await writer.writeBurst(serializeReplayTruncated())
        if (!alive) return
      }
    }

    heartbeat = setInterval(() => {
      writer?.offer(serializeHeartbeat())
    }, heartbeatMs)
    if (typeof heartbeat.unref === 'function') heartbeat.unref()
  })
}
