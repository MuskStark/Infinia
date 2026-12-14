/**
 * Error codes of the context domain (S-05 R10/R11). They surface as
 * `turn.failed` `error.code` values by the turn layer; the payload shape
 * `{ code, message }` is the protocol `ToolError` shape.
 */

export type ContextErrorCode = 'COMPACTION_FAILED' | 'CONTEXT_OVERFLOW'

export class ContextError extends Error {
  readonly code: ContextErrorCode

  constructor(code: ContextErrorCode, message: string) {
    super(message)
    this.name = 'ContextError'
    this.code = code
  }
}
