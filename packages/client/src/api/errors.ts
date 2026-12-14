/**
 * `ApiError` — the single failure type thrown by every `createApi` function
 * (card F0.3). It carries the HTTP `status`, the error `code`, the English
 * developer `message` and the envelope `details`.
 *
 * `code` holds a server code from the S-15 table whenever the failure body was
 * a valid error envelope. The two codes below are INVENTED BY THIS CLIENT and
 * are NOT part of the S-15 server error code table:
 *
 * - `INVALID_RESPONSE` — the response body was not valid JSON or failed the
 *   protocol schema; `status` keeps the HTTP status of that response.
 * - `NETWORK_FAILED` — the injected `fetch` rejected before any response
 *   arrived; there is no HTTP status, so `status` is 0.
 *
 * Cancelled requests are not wrapped: when the caller's `AbortSignal` fired,
 * the original abort error propagates unchanged so callers can detect aborts.
 */
export const INVALID_RESPONSE = 'INVALID_RESPONSE'
export const NETWORK_FAILED = 'NETWORK_FAILED'

export interface ApiErrorFields {
  status: number
  code: string
  message: string
  details?: unknown
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details: unknown

  constructor(fields: ApiErrorFields) {
    super(fields.message)
    this.name = 'ApiError'
    this.status = fields.status
    this.code = fields.code
    this.details = fields.details
  }
}
