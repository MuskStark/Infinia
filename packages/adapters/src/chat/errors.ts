/**
 * Upstream error classification (S-06 上游错误码表): four codes, all surfaced
 * through the turn loop as `turn.failed` `error.code` and mapped to HTTP 502
 * by `packages/protocol/src/errors.ts` (`UPSTREAM_*` prefix).
 */

import { asRecord } from './json.js'

export const UpstreamErrorCodes = [
  'UPSTREAM_AUTH_FAILED',
  'UPSTREAM_RATE_LIMITED',
  'UPSTREAM_CONTEXT_OVERFLOW',
  'UPSTREAM_PROVIDER_FAILED',
] as const
export type UpstreamCode = (typeof UpstreamErrorCodes)[number]

export interface UpstreamErrorOptions {
  readonly retryable?: boolean
  /** Only set for `UPSTREAM_RATE_LIMITED` when the upstream sent `Retry-After`. */
  readonly retryAfterMs?: number
  /** R17: set at throw time once visible output was released to the consumer. */
  readonly committed?: boolean
}

/** Classified upstream failure; `message` is already key-redacted (S-06 R7). */
export class UpstreamError extends Error {
  readonly code: UpstreamCode
  readonly retryable: boolean
  readonly retryAfterMs: number | undefined
  /**
   * R17: the stream layer sets this on a thrown error when the attempt had
   * already committed visible output (`retry.ts` refuses to replay those);
   * `undefined` means the failure happened before the stream layer ran.
   */
  committed: boolean | undefined

  constructor(code: UpstreamCode, message: string, options: UpstreamErrorOptions = {}) {
    super(message)
    this.name = 'UpstreamError'
    this.code = code
    this.retryable = options.retryable ?? false
    this.retryAfterMs = options.retryAfterMs
    this.committed = options.committed
  }
}

/** Replace every occurrence of `secret` in `message` with `***` (S-06 R7). */
export function redact(message: string, secret: string | undefined | null): string {
  if (secret === undefined || secret === null || secret === '') return message
  return message.split(secret).join('***')
}

/** Body markers that identify a context-window overflow across vendors. */
const CONTEXT_OVERFLOW_MARKERS: readonly string[] = [
  'context_length_exceeded',
  'context length',
  'maximum context',
  'prompt is too long',
  'prompt too long',
  'token limit',
  'exceeds the maximum',
]

/** True when the provider message identifies a context overflow (S-06 R5). */
export function messageIndicatesContextOverflow(message: string): boolean {
  const lowered = message.toLowerCase()
  return CONTEXT_OVERFLOW_MARKERS.some((marker) => lowered.includes(marker))
}

/** Extract `error.message` / `error.error.message`-style message from a body. */
export function errorMessageFromBody(bodyText: string): string {
  try {
    const parsed: unknown = JSON.parse(bodyText)
    if (typeof parsed === 'object' && parsed !== null) {
      const record = parsed as Record<string, unknown>
      const error = record['error']
      if (typeof error === 'object' && error !== null) {
        const message = (error as Record<string, unknown>)['message']
        if (typeof message === 'string' && message !== '') return message
      }
      const direct = record['message']
      if (typeof direct === 'string' && direct !== '') return direct
    }
  } catch {
    // fall through: not JSON, use the raw body
  }
  return bodyText
}

function rateError(message: string, retryAfterMs: number | null): UpstreamError {
  return new UpstreamError('UPSTREAM_RATE_LIMITED', message, {
    retryable: true,
    ...(retryAfterMs !== null ? { retryAfterMs } : {}),
  })
}

/**
 * R18 (2026-12-04 补): vendor business codes that make the failure terminal —
 * quota/balance exhaustion can never succeed on retry, whatever HTTP status
 * rides along. One constant; string or numeric codes both match.
 */
export const TERMINAL_BUSINESS_ERROR_CODES: readonly string[] = [
  'insufficient_quota',
  'credit_balance_exhausted',
  'insufficient_user_quota',
  'balance_not_enough',
  '1113',
  '1112',
]

/** R18: true when `value` names a terminal quota/balance code. */
export function isTerminalBusinessCode(value: unknown): boolean {
  if (typeof value !== 'string' && typeof value !== 'number') return false
  return TERMINAL_BUSINESS_ERROR_CODES.includes(String(value))
}

/** R18: the terminal business failure — never retried, vendor message kept. */
export function terminalBusinessError(args: {
  message?: string | undefined
  apiKey?: string | undefined
}): UpstreamError {
  const vendor = args.message !== undefined && args.message !== '' ? args.message : 'quota or balance exhausted'
  return new UpstreamError(
    'UPSTREAM_PROVIDER_FAILED',
    redact(`provider business error (terminal): ${vendor}`, args.apiKey),
  )
}

/** Code candidates on a vendor error payload (top level and nested). */
function businessCodeCandidates(record: Record<string, unknown>): unknown[] {
  const nested = asRecord(record['error'])
  const baseResp = asRecord(record['base_resp'])
  return [
    record['code'],
    record['type'],
    record['status_code'],
    ...(nested !== null ? [nested['code'], nested['type'], nested['status_code']] : []),
    ...(baseResp !== null ? [baseResp['status_code']] : []),
  ]
}

/** First non-empty message string on a vendor error payload. */
function businessMessageOf(record: Record<string, unknown>): string | undefined {
  const nested = asRecord(record['error'])
  const baseResp = asRecord(record['base_resp'])
  for (const candidate of [record['message'], nested?.['message'], baseResp?.['status_msg']]) {
    if (typeof candidate === 'string' && candidate !== '') return candidate
  }
  return undefined
}

/**
 * R18: inspect one parsed provider payload for terminal business markers — a
 * `success: false` body or a `TERMINAL_BUSINESS_ERROR_CODES` hit on the
 * code/type fields. Returns null when the payload carries none and the caller
 * keeps its regular classification.
 */
export function terminalBusinessErrorFromPayload(
  payload: unknown,
  apiKey?: string | undefined,
): UpstreamError | null {
  const record = asRecord(payload)
  if (record === null) return null
  const terminal = record['success'] === false || businessCodeCandidates(record).some(isTerminalBusinessCode)
  if (!terminal) return null
  return terminalBusinessError({ message: businessMessageOf(record), apiKey })
}

/**
 * R5: classify a non-2xx response. `errorType` is the vendor error family
 * (e.g. Anthropic `rate_limit_error`, Gemini `RESOURCE_EXHAUSTED`) and takes
 * precedence over the status code when it identifies auth or rate limiting.
 * R18: a terminal business code outranks the HTTP status entirely (a
 * quota-exhausted 429 must not enter the rate-limit retry loop).
 */
export function classifyUpstreamFailure(args: {
  status: number
  message: string
  errorType?: string | undefined
  errorCode?: unknown
  apiKey?: string | undefined
  retryAfterMs?: number | null
}): UpstreamError {
  const message = redact(args.message, args.apiKey)
  if (isTerminalBusinessCode(args.errorCode) || isTerminalBusinessCode(args.errorType)) {
    return terminalBusinessError({ message })
  }
  const retryAfterMs = args.retryAfterMs ?? null
  const type = args.errorType ?? ''
  if (type === 'authentication_error' || type === 'permission_error') {
    return new UpstreamError('UPSTREAM_AUTH_FAILED', message)
  }
  if (type === 'UNAUTHENTICATED' || type === 'PERMISSION_DENIED') {
    return new UpstreamError('UPSTREAM_AUTH_FAILED', message)
  }
  if (type === 'rate_limit_error' || type === 'RESOURCE_EXHAUSTED') {
    return rateError(message, retryAfterMs)
  }
  if (args.status === 401 || args.status === 403) {
    return new UpstreamError('UPSTREAM_AUTH_FAILED', message)
  }
  if (args.status === 429) return rateError(message, retryAfterMs)
  if (args.status < 500 && messageIndicatesContextOverflow(message)) {
    return new UpstreamError('UPSTREAM_CONTEXT_OVERFLOW', message)
  }
  return new UpstreamError('UPSTREAM_PROVIDER_FAILED', message, { retryable: args.status >= 500 })
}

/** R5: classify an in-stream `error` frame (Anthropic overloaded_error etc.). */
export function classifyStreamError(args: {
  errorType: string
  message: string
  apiKey?: string | undefined
}): UpstreamError {
  const message = redact(args.message, args.apiKey)
  if (args.errorType === 'overloaded_error') {
    return new UpstreamError('UPSTREAM_PROVIDER_FAILED', message, { retryable: true })
  }
  const classified = classifyUpstreamFailure({
    status: args.errorType === 'invalid_request_error' ? 400 : 500,
    message,
    errorType: args.errorType,
    apiKey: undefined,
  })
  return classified
}

/** R5/R7: a network-level failure (fetch rejected) → retryable provider failure. */
export function wrapNetworkError(error: unknown, apiKey?: string | undefined): UpstreamError {
  const detail = error instanceof Error ? error.message : String(error)
  return new UpstreamError('UPSTREAM_PROVIDER_FAILED', redact(`provider request failed: ${detail}`, apiKey), {
    retryable: true,
  })
}
