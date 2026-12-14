/**
 * Caller-facing error codes raised by the turn machine (spec S-01 R1, R3,
 * R12, R19; `HOOK_DENIED` card C28 — specs/hooks/SPEC.md R12). HTTP status
 * mapping stays in the server layer; the codes follow the §3.2 table
 * (`SESSION_BUSY` → 409, `UNPROCESSABLE_*` → 422; `HOOK_DENIED` only rides
 * the `turn.failed` frame, the HTTP table has no row for it).
 */
export type TurnErrorCode =
  | 'SESSION_BUSY'
  | 'UNPROCESSABLE_SESSION_IDLE'
  | 'UNPROCESSABLE_NO_MODEL'
  | 'HOOK_DENIED'

/** Error with a stable machine-readable code for the turn domain. */
export class TurnError extends Error {
  readonly code: TurnErrorCode

  constructor(code: TurnErrorCode, message: string) {
    super(message)
    this.name = 'TurnError'
    this.code = code
  }
}
