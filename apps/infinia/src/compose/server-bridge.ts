import * as server from '@infinia/v2-server'
import type { Logger } from '@infinia/v2-protocol'
import type { CreateAppOptions, InMemoryEventBus } from '@infinia/v2-server'

/**
 * Bridge to the server package's review-hardening options (specs/http R46 补
 * and the non-loopback bind rule, 〔2026-12-13 补 · 代码审查〕).
 *
 * This app type-checks against `packages/server/dist`, which may predate
 * those options. They are therefore declared structurally here — identical
 * to the server's own types — and passed through unchanged: with a rebuilt
 * server they are ordinary `CreateAppOptions` members. Delete this module and
 * inline the two calls once the server types are in the dist.
 */

/** The `CreateAppOptions` members added by the review hardening. */
export interface HardenedAppOptions {
  /** True when a replay cannot be complete (the bounded event log). */
  replayTruncated?: (sessionId: string | null, afterSeq: number) => boolean
  /** Whether hosted HTML carries the host token; `false` on a remote bind. */
  hostTokenInHtml?: boolean
}

/** The bus member that reports evicted events (`InMemoryEventBus.replayIsTruncated`). */
interface BoundedBus {
  replayIsTruncated?(afterSeq: number): boolean
}

/** Passes the hardening options through to `createApp`. */
export function serverAppOptions(options: CreateAppOptions & HardenedAppOptions): CreateAppOptions {
  return options
}

/**
 * True when the bus evicted events newer than `afterSeq`; `false` for a
 * one-session stream (it replays the session log) and with a server build
 * that predates the bounded log.
 */
export function replayTruncated(bus: InMemoryEventBus): (sessionId: string | null, afterSeq: number) => boolean {
  return (sessionId, afterSeq) => {
    if (sessionId !== null) return false
    return (bus as BoundedBus).replayIsTruncated?.(afterSeq) === true
  }
}

/** The module member that installs the uncoded-500 log sink (`setInternalErrorSink`). */
interface SinkCapableServer {
  setInternalErrorSink?(sink: ((report: { error: unknown; method: string; url: string }) => void) | null): void
}

/**
 * Sends every uncoded 500 (whose text never reaches the client) to the host
 * logger; `null` restores the server's default. No-op with a server build
 * that predates the sink.
 */
export function routeInternalErrorsTo(logger: Logger | null): void {
  const target = server as SinkCapableServer
  if (target.setInternalErrorSink === undefined) return
  target.setInternalErrorSink(
    logger === null
      ? null
      : ({ error, method, url }) => {
          const text = error instanceof Error ? error.message : String(error)
          logger.error('unhandled request error', {
            method,
            url,
            message: text,
            stack: error instanceof Error ? (error.stack ?? '') : '',
          })
        },
  )
}
