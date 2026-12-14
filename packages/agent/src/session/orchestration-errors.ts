import { SessionError } from './errors.js'

/**
 * Caller-facing error codes raised by the session orchestrator (S-01/S-04,
 * card R1.6) that the turn machine and the log service do not already carry:
 * a duplicate session id, an edit-and-resend without a user-input target
 * (S-01 R20/E17), a queue operation on a turn that is not queued (S-01 R16)
 * and a decision for an approval nobody is waiting on. HTTP status mapping
 * stays in the server layer (§3.2).
 */
export type SessionOrchestrationErrorCode =
  | 'SESSION_EXISTS'
  | 'UNPROCESSABLE_REWIND_TARGET'
  | 'QUEUED_TURN_NOT_FOUND'
  | 'APPROVAL_NOT_FOUND'

/** Error with a stable machine-readable code for the orchestration domain. */
export class SessionOrchestrationError extends Error {
  readonly code: SessionOrchestrationErrorCode

  constructor(code: SessionOrchestrationErrorCode, message: string) {
    super(message)
    this.name = 'SessionOrchestrationError'
    this.code = code
  }
}

/** Normalizes an unknown thrown value into a coded `SessionError` (R7 path). */
export function sessionErrorFrom(error: unknown): SessionError {
  if (error instanceof SessionError) return error
  const message = error instanceof Error ? error.message : String(error)
  return new SessionError('SESSION_LOG_CORRUPT', message)
}
