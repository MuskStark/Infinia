/**
 * Error surface of the excel engine (specs/excel/SPEC.md 错误码 table, cards
 * R6.2a/R6.2b): one class carrying the table's codes plus the optional
 * `details` the table lists (`details.path` for INVALID_PLAN, `details.sheet`
 * for UNKNOWN_SHEET / DUPLICATE_RULE / ROW_LIMIT_EXCEEDED, `details.matches`
 * for AMBIGUOUS_COLUMN; R6.2b adds `details.cause`/`details.undo` for the
 * SPLIT_FAILED / SPLIT_CANCELLED write phase).
 */

export type ExcelErrorCode =
  | 'INVALID_PLAN'
  | 'UNSUPPORTED_FILE'
  | 'NOT_FOUND'
  | 'PATH_OUTSIDE_ROOT'
  | 'FILE_TOO_LARGE'
  | 'NOT_A_WORKBOOK'
  | 'ROW_LIMIT_EXCEEDED'
  | 'UNKNOWN_SHEET'
  | 'UNKNOWN_COLUMN'
  | 'AMBIGUOUS_COLUMN'
  | 'DUPLICATE_RULE'
  | 'NO_SPLIT_RULES'
  | 'SPLIT_FAILED'
  | 'SPLIT_CANCELLED'
  | 'WORKSPACE_UNAVAILABLE'

/** Error with a stable machine-readable code for the excel domain. */
export class ExcelError extends Error {
  readonly code: ExcelErrorCode
  readonly details?: Record<string, unknown>

  constructor(code: ExcelErrorCode, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'ExcelError'
    this.code = code
    if (details !== undefined) this.details = details
  }
}

/** Port failure code that keeps its own identity through the mapping. */
const PORT_NOT_FOUND = 'NOT_FOUND'
/** Port failure codes that collapse onto `PATH_OUTSIDE_ROOT` (R1). */
const PORT_OUT_OF_ROOT = new Set(['PATH_OUTSIDE_ROOT', 'PATH_CYCLE'])

/**
 * Map a thrown `FsPort` rejection onto the excel error surface (card R6.2a,
 * 错误): `NOT_FOUND` stays, `PATH_OUTSIDE_ROOT`/`PATH_CYCLE` collapse to
 * `PATH_OUTSIDE_ROOT`, the port's message passes through; anything else is
 * rethrown untouched. Always throws.
 */
export function mapPortError(error: unknown): never {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : ''
  const message = error instanceof Error ? error.message : String(error)
  if (code === PORT_NOT_FOUND) throw new ExcelError('NOT_FOUND', message)
  if (PORT_OUT_OF_ROOT.has(code)) throw new ExcelError('PATH_OUTSIDE_ROOT', message)
  throw error
}
