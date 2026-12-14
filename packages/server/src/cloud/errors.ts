import { CloudError } from '@infinia/v2-cloud'
import type { FastifyInstance, FastifyReply } from 'fastify'

import { isInternalFailure, reportInternalError, sendError, toErrorResponse } from '../errors.js'

/**
 * Error handling of the cloud host: a `CloudError` (the refusal type of the
 * cloud domain services) becomes the plan §3.2 envelope with the status,
 * `details` and `Retry-After` it carries; Fastify's own body errors become
 * the codes the specs name; everything else goes through the shared handler.
 */

/** Transport errors of Fastify's body parsing, by code. */
const BODY_ERROR_CODES: Readonly<Record<string, string>> = {
  FST_ERR_CTP_BODY_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  FST_ERR_CTP_INVALID_JSON_BODY: 'INVALID_BODY',
  FST_ERR_CTP_EMPTY_JSON_BODY: 'INVALID_BODY',
}

function statusCarrierOf(error: unknown): { code?: unknown; statusCode?: unknown; message?: unknown } {
  return typeof error === 'object' && error !== null ? (error as { code?: unknown; statusCode?: unknown; message?: unknown }) : {}
}

export function installCloudErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply: FastifyReply) => {
    if (error instanceof CloudError) {
      if (error.retryAfterSec !== undefined) reply.header('retry-after', String(error.retryAfterSec))
      const body = error.details === undefined ? { code: error.code, message: error.message } : { code: error.code, message: error.message, details: error.details }
      void reply.code(error.status).send({ error: body })
      return
    }
    const carrier = statusCarrierOf(error)
    const mapped = typeof carrier.code === 'string' ? BODY_ERROR_CODES[carrier.code] : undefined
    if (mapped !== undefined) {
      const message = typeof carrier.message === 'string' ? carrier.message : 'request body could not be read'
      void reply.code(mapped === 'PAYLOAD_TOO_LARGE' ? 413 : 400).send({ error: { code: mapped, message } })
      return
    }
    // 〔2026-12-13 补 · 代码审查〕: an uncoded 500 answers with the fixed
    // message; the original error only reaches the internal error sink.
    const { status } = toErrorResponse(error)
    if (isInternalFailure(error, status)) {
      reportInternalError(error, request.raw.method ?? '', request.raw.url ?? '')
    }
    sendError(reply, error)
  })
}
