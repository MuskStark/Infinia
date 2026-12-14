/**
 * Error codes raised by the session log domain (S-04): corrupt log lines
 * (R7), out-of-range `seq` arguments (R11/R12) and unknown sessions (R21).
 * HTTP status mapping stays in the server layer; `SESSION_LOG_CORRUPT`
 * maps to 500 per S-04 R7, the others follow the §3.2 table.
 */
export type SessionErrorCode = 'SESSION_LOG_CORRUPT' | 'INVALID_SEQ' | 'SESSION_NOT_FOUND'

/** Error with a stable machine-readable `code` for the session domain. */
export class SessionError extends Error {
  readonly code: SessionErrorCode

  constructor(code: SessionErrorCode, message: string) {
    super(message)
    this.name = 'SessionError'
    this.code = code
  }
}
