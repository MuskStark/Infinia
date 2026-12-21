/**
 * Shared shapes of the contact-import engine (specs/mail R10–R16): grid rows
 * produced by the CSV and workbook readers, the row/file error accounting,
 * and the file-level failure the readers raise. Pure data — no ports, no
 * storage shapes; the adapters layer maps these onto its documents.
 */

/** One non-blank source row: `row` numbers like the source shows them (CSV from 2, spreadsheet numbers). */
export interface ImportGridRow {
  row: number
  cells: string[]
}

/** One row-level problem (`row` 0 marks a file-level note, R10/R12). */
export interface ImportRowError {
  row: number
  message: string
}

/** The codes a file-level abort carries (R12, digest §8). */
export type ImportFileErrorCode = 'EMAIL_COLUMN_MISSING' | 'READ_FAILED'

/** A file-level abort: the whole import cannot proceed (missing email column, unreadable workbook). */
export class ImportFileError extends Error {
  readonly code: ImportFileErrorCode

  constructor(code: ImportFileErrorCode, message: string) {
    super(message)
    this.name = 'ImportFileError'
    this.code = code
  }
}

/** One data row mapped onto the four logical columns; cell text is raw (validation plans it, R14). */
export interface ImportSourceRow {
  row: number
  email: string
  nickname: string
  notes: string
  tags: string
}

/** The parsed file: data rows in order plus the file-level notes (extra sheets, R10). */
export interface ImportSource {
  rows: ImportSourceRow[]
  fileErrors: ImportRowError[]
}
