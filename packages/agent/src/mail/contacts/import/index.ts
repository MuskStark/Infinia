/**
 * Contact-import engine barrel (specs/mail R10–R16): the pure CSV/workbook
 * readers, the alias and tag-split rules, and the duplicate planner. Bytes
 * in, plans out — the built-in email server's import module supplies the
 * file bytes through its `FsPort` and applies the plan to its documents.
 */

export {
  ImportFileError,
  type ImportFileErrorCode,
  type ImportGridRow,
  type ImportRowError,
  type ImportSource,
  type ImportSourceRow,
} from './types.js'

export { parseCsvGrid, detectCsvDelimiter } from './csv.js'

export {
  EMAIL_COLUMN_MISSING_MESSAGE,
  mapHeaderColumns,
  requireEmailColumn,
  type ImportColumnRole,
} from './aliases.js'

export { splitTagCell } from './tag-split.js'

export { ignoredSheetsError, parseXlsxGrid, type XlsxGridResult } from './xlsx.js'

export { FILE_EMPTY_MESSAGE, readImportSource } from './source.js'

export {
  nextIdOf,
  planImport,
  type DuplicateMode,
  type ImportOptions,
  type ImportPlan,
  type ImportPlanContext,
  type ImportPlanCounts,
  type ImportPlannedContact,
  type ImportPlannedTag,
} from './plan.js'

export type { ImportExistingContact, ImportExistingTag } from './shapes.js'
