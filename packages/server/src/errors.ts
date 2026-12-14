import { httpStatusOf } from '@infinia/v2-protocol'

import type { FastifyInstance, FastifyReply } from 'fastify'

/**
 * HTTP error handling (S-15 R4): every failure is reported as the envelope
 * `{ error: { code, message, details } }` with English developer messages;
 * the status comes from `protocol/errors.ts` and codes outside the mapping
 * table collapse to 500.
 */

export interface ApiErrorOptions {
  /** Machine-readable code from the S-15 error table. */
  code: string
  /** English developer message (user-facing text lives in the frontend i18n). */
  message: string
  /** Structured detail, typically `{ path: '<field>' }` for 400s (S-15 R6). */
  details?: unknown
  /**
   * Route-specific status override when one code maps to different statuses
   * per route (S-15 R4 + the 2026-12-14 hook row: the inbound hook answers
   * 409 for `WORKFLOW_NOT_FOUND` while the workflow routes answer 404).
   */
  status?: number
}

/** Coded failure thrown by route handlers and server-side services. */
export class ApiError extends Error {
  readonly code: string
  readonly details: unknown
  /** When set, wins over the code→status table (see {@link ApiErrorOptions.status}). */
  readonly status: number | undefined

  constructor(options: ApiErrorOptions) {
    super(options.message)
    this.name = 'ApiError'
    this.code = options.code
    this.details = options.details
    this.status = options.status
  }
}

/** `{ code, message, details? }` payload of a failure body. */
export interface ErrorEnvelopeBody {
  code: string
  message: string
  details?: unknown
}

/** Full failure body: `{ error: { code, message, details? } }` (S-15). */
export interface ErrorEnvelope {
  error: ErrorEnvelopeBody
}

/** Domain errors carry a string `code` property (e.g. agent `SessionError`). */
interface CodedCarrier {
  code?: unknown
  message?: unknown
}

/** Fastify transport errors carry a numeric `statusCode`. */
interface StatusCarrier {
  statusCode?: unknown
}

function codeOf(error: unknown): string {
  if (error instanceof ApiError) return error.code
  if (error instanceof Error) {
    const carrier = error as CodedCarrier
    if (typeof carrier.code === 'string') return carrier.code
  }
  return 'INTERNAL'
}

function detailsOf(error: unknown): unknown {
  return error instanceof ApiError ? error.details : undefined
}

/** The only message an uncoded 500 carries to the client. */
export const INTERNAL_ERROR_MESSAGE = 'Internal server error'

/** One uncoded 500, handed to the internal error sink for the server log. */
export interface InternalErrorReport {
  /** The thrown value, unmodified. */
  error: unknown
  /** HTTP method and URL of the failed request. */
  method: string
  url: string
}

/** Receives every uncoded 500 (〔2026-12-13 补 · 代码审查〕). */
export type InternalErrorSink = (report: InternalErrorReport) => void

function defaultInternalErrorSink(report: InternalErrorReport): void {
  console.error(
    `[infinia] unhandled request error ${report.method} ${report.url}:`,
    report.error instanceof Error ? report.error.stack ?? report.error.message : report.error,
  )
}

let internalErrorSink: InternalErrorSink = defaultInternalErrorSink

/**
 * Routes every uncoded 500 to `sink` — the raw error goes to the server log
 * and only `INTERNAL_ERROR_MESSAGE` to the client (a cloud deployment must
 * not leak internal failures). `null` restores the `console.error` default.
 */
export function setInternalErrorSink(sink: InternalErrorSink | null): void {
  internalErrorSink = sink ?? defaultInternalErrorSink
}

export function reportInternalError(error: unknown, method: string, url: string): void {
  try {
    internalErrorSink({ error, method, url })
  } catch {
    // A failing log sink must not turn a 500 into a crashed request.
  }
}

/**
 * The client-facing message. An uncoded failure answering 500 never carries
 * the original text — only the log does (〔2026-12-13 补 · 代码审查〕); an
 * `ApiError` message is authored by the route that raised it and is safe.
 */
function messageOf(error: unknown, status: number): string {
  if (status === 500 && !(error instanceof ApiError)) return INTERNAL_ERROR_MESSAGE
  if (error instanceof Error && error.message !== '') return error.message
  return INTERNAL_ERROR_MESSAGE
}

/**
 * Maps any thrown value to its HTTP status and error envelope. Uncoded errors
 * become `INTERNAL`; codes outside the mapping table yield 500 (S-15 R4) but
 * keep Fastify's transport status (e.g. malformed JSON body → 400) when it
 * carries one in the 4xx range.
 */
export function toErrorResponse(error: unknown): { status: number; envelope: ErrorEnvelope } {
  const code = codeOf(error)
  const statusOverride = error instanceof ApiError ? error.status : undefined
  let status = statusOverride ?? httpStatusOf(code)
  if (status >= 500) {
    const statusCode = (error as StatusCarrier).statusCode
    if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) {
      status = statusCode
    }
  }
  const message = messageOf(error, status)
  const details = detailsOf(error)
  const body: ErrorEnvelopeBody =
    details === undefined ? { code, message } : { code, message, details }
  return { status, envelope: { error: body } }
}

/** Sends `error` on `reply` as the S-15 error envelope. */
export function sendError(reply: FastifyReply, error: unknown): FastifyReply {
  const { status, envelope } = toErrorResponse(error)
  return reply.code(status).send(envelope)
}

/** True for the failures whose text must stay out of the response. */
export function isInternalFailure(error: unknown, status: number): boolean {
  return status === 500 && !(error instanceof ApiError)
}

/** Installs the global envelope error handler on the instance. */
export function installErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply) => {
    const { status, envelope } = toErrorResponse(error)
    if (isInternalFailure(error, status)) reportInternalError(error, request.raw.method ?? '', request.raw.url ?? '')
    return reply.code(status).send(envelope)
  })
}
