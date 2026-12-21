/// <reference types="node" />

/**
 * Learning platform port (specs/happylearning S-29): one authenticated HTTP
 * round-trip against the enterprise learning platform, with arbitrary request
 * headers. The engine (packages/agent/src/learning) is pure — request
 * building, response parsing and error classification arrive here; adapters
 * provide the fetch implementation at the composition root. The PASSKEY and
 * the `m0biletoken` it carries are secrets: they must never be logged or
 * returned by a tool (specs/happylearning R7).
 */

/** One request the engine assembled (specs/happylearning R8/R11/R13). */
export interface LearningRequest {
  method: 'GET' | 'POST'
  /** Absolute URL, query parameters already appended in the rule's order. */
  url: string
  /** Final header table after profile merge, dynamic and fixed headers. */
  headers: Record<string, string>
  /** Request body as text; absent reads as an empty body (specs/happylearning R8). */
  body?: string
}

/** One platform response; the port never throws on HTTP status. */
export interface LearningResponse {
  status: number
  /** Response headers with lowercased names. */
  headers: Record<string, string>
  /** Response body decoded with the platform's character set (R16: UTF-8, GB18030 fallback). */
  body: string
}

/**
 * The learning platform port (specs/happylearning S-29): transmits one
 * assembled request verbatim and resolves with status, headers and the
 * decoded body. HTTP error statuses resolve normally — the engine classifies
 * them (R16). Network-level failures and timeouts reject (the adapter maps
 * them to `PLATFORM_UNREACHABLE`).
 */
export interface LearningPort {
  fetch(request: LearningRequest, signal?: AbortSignal): Promise<LearningResponse>
}

/** Every code a {@link LearningError} carries (specs/happylearning R1–R16). */
export const LearningErrorCodes = [
  'CONFIG_INVALID',
  'PASSKEY_MISSING_TOKEN',
  'LEARNING_NOT_CONFIGURED',
  'SESSION_EXPIRED',
  'PLATFORM_HTTP_ERROR',
  'PLATFORM_UNREACHABLE',
  'PLATFORM_BAD_JSON',
  'PLATFORM_REJECTED',
  'PROGRESS_MISSING',
] as const

export type LearningErrorCode = (typeof LearningErrorCodes)[number]

/**
 * Coded failure of the learning domain (specs/happylearning R16); the message
 * is an English developer message, never user-facing text. Messages embed no
 * PASSKEY or token: platform-provided fragments pass through `redact` first.
 */
export class LearningError extends Error {
  readonly code: LearningErrorCode

  constructor(code: LearningErrorCode, message: string) {
    super(message)
    this.name = 'LearningError'
    this.code = code
  }
}
