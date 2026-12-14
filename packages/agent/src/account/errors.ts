/**
 * Account-domain error surface (specs/account S-24): `ACCOUNT_CONFLICT` — a
 * sign-in was requested while not `signed-out` — and
 * `UNPROCESSABLE_CLOUD_UNCONFIGURED` — the resolved cloud origin is the empty
 * string. The server maps the thrown `code` onto the HTTP status via
 * `protocol/errors.ts`; every other failure inside the service carries the
 * cloud's own error code (or `CLOUD_UNREACHABLE`) instead of this class.
 */

export const ACCOUNT_ERROR_CODES = ['ACCOUNT_CONFLICT', 'UNPROCESSABLE_CLOUD_UNCONFIGURED'] as const

export type AccountErrorCode = (typeof ACCOUNT_ERROR_CODES)[number]

/** Coded failure; the message is an English developer message, never user text. */
export class AccountError extends Error {
  readonly code: string

  constructor(code: AccountErrorCode | string, message: string) {
    super(message)
    this.name = 'AccountError'
    this.code = code
  }
}
