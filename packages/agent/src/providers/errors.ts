import type { z } from 'zod'

/**
 * Provider-domain error surface (S-15 error table): `INVALID_BODY` (400),
 * `PROVIDER_NOT_FOUND` (404), `MODEL_NOT_FOUND` (404, R51 — the remove route's
 * non-custom id), `MODEL_ALREADY_EXISTS` (409, R51 — the add route's duplicate
 * id) and `UPSTREAM_PROVIDER_FAILED` (502, the sync route's upstream-unreachable
 * code — R24 keeps `test` at 200 with `ok:false`). The upstream classification
 * codes (`UPSTREAM_AUTH_FAILED` and friends) only ever appear inside a
 * `TestResult`, never as thrown codes (R24).
 */

export type ProviderErrorCode =
  | 'INVALID_BODY'
  | 'PROVIDER_NOT_FOUND'
  | 'MODEL_NOT_FOUND'
  | 'MODEL_ALREADY_EXISTS'
  | 'UPSTREAM_PROVIDER_FAILED'

/** Coded failure; `path` names the offending body field for `INVALID_BODY`. */
export class ProviderError extends Error {
  readonly code: ProviderErrorCode
  readonly path: string | undefined

  constructor(code: ProviderErrorCode, message: string, path?: string) {
    super(message)
    this.name = 'ProviderError'
    this.code = code
    this.path = path
  }
}

/**
 * R7 key hygiene, local form (the adapters own the canonical `redact`, but the
 * agent core must not import adapters): every occurrence of `secret` in
 * `message` becomes `***`. Applied to every message this domain emits or
 * forwards, so a key echoed by an upstream can never reach a response.
 */
export function redactSecret(message: string, secret: string | undefined | null): string {
  if (secret === undefined || secret === null || secret === '') return message
  return message.split(secret).join('***')
}

/**
 * S-06 上游错误码表, structural form: an error carrying one of the four
 * `UPSTREAM_*` classification codes keeps it (a `TestResult.error.code`),
 * everything else collapses to `UPSTREAM_PROVIDER_FAILED`.
 */
export function upstreamCodeOf(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const code = (error as { code?: unknown }).code
    if (
      typeof code === 'string' &&
      (code === 'UPSTREAM_AUTH_FAILED' ||
        code === 'UPSTREAM_RATE_LIMITED' ||
        code === 'UPSTREAM_CONTEXT_OVERFLOW' ||
        code === 'UPSTREAM_PROVIDER_FAILED')
    ) {
      return code
    }
  }
  return 'UPSTREAM_PROVIDER_FAILED'
}

/** English message of an unknown thrown value, safe to embed in a result. */
export function messageOf(error: unknown): string {
  if (error instanceof Error && error.message !== '') return error.message
  return String(error)
}

/** Field path of the first zod issue, dotted; `body` when there is none. */
export function firstIssuePath(error: z.ZodError): string {
  const issue = error.issues[0]
  if (issue === undefined) return 'body'
  if (issue.path.length === 0) {
    const keys = (issue as { keys?: readonly string[] }).keys
    return keys !== undefined && keys[0] !== undefined ? keys[0] : 'body'
  }
  return issue.path.map((segment) => String(segment)).join('.')
}
