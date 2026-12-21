/**
 * Source building for contact import (specs/mail R10–R12): picks the reader
 * by extension — `.csv`/`.txt` text, `.xlsx` workbook, anything else by the
 * first two bytes (`PK` → workbook, else text) — maps the header through the
 * R12 aliases, and answers the data rows plus the file-level notes. A header
 * without an email column raises the single `EMAIL_COLUMN_MISSING` abort; an
 * entirely empty source answers the row-0 "File is empty" note instead.
 */

import { mapHeaderColumns, requireEmailColumn } from './aliases.js'
import { parseCsvGrid } from './csv.js'
import type { ImportGridRow, ImportRowError, ImportSource } from './types.js'
import { ImportFileError } from './types.js'
import { ignoredSheetsError, parseXlsxGrid } from './xlsx.js'

/** The wording of the row-0 note for a source with no rows at all (digest §8). */
export const FILE_EMPTY_MESSAGE = 'File is empty'

type SourceFormat = 'text' | 'xlsx'

/** R10: `.csv`/`.txt` → text, `.xlsx` → workbook, otherwise sniff the `PK` magic. */
function sourceFormat(fileName: string, bytes: Uint8Array): SourceFormat {
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) return 'text'
  if (lower.endsWith('.xlsx')) return 'xlsx'
  if (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b) return 'xlsx'
  return 'text'
}

function cellAt(cells: readonly string[], index: number | undefined): string {
  if (index === undefined) return ''
  return cells[index] ?? ''
}

/**
 * Reads and maps the import source (R10–R12): grid, header row (the first
 * physical row for CSV; the first row mapping any logical column for a
 * workbook), alias mapping, and the data rows. Raises `ImportFileError`
 * (`EMAIL_COLUMN_MISSING` / `READ_FAILED`) when the file cannot be planned.
 */
export function readImportSource(fileName: string, bytes: Uint8Array): ImportSource {
  const format = sourceFormat(fileName, bytes)
  const fileErrors: ImportRowError[] = []

  let grid: ImportGridRow[]
  let headerIndex: number
  if (format === 'xlsx') {
    const parsed = parseXlsxGrid(bytes, fileName)
    if (parsed.ignoredSheetNames.length > 0) {
      fileErrors.push(ignoredSheetsError(parsed.ignoredSheetNames))
    }
    grid = parsed.rows
    // The header is the first row mapping at least one logical column (digest §8).
    headerIndex = grid.findIndex((row) => mapHeaderColumns(row.cells) !== null)
  } else {
    grid = parseCsvGrid(bytes)
    headerIndex = 0
  }

  if (grid.length === 0) {
    fileErrors.push({ row: 0, message: FILE_EMPTY_MESSAGE })
    return { rows: [], fileErrors }
  }

  const headerRow = grid[headerIndex]
  if (headerRow === undefined) {
    throw new ImportFileError('EMAIL_COLUMN_MISSING', "Missing an email column (expected a header like 'email', 'E-mail', or '邮箱')")
  }
  const mapped = requireEmailColumn(mapHeaderColumns(headerRow.cells))

  const rows = grid.slice(headerIndex + 1).map((gridRow) => ({
    row: gridRow.row,
    email: cellAt(gridRow.cells, mapped.get('email')),
    nickname: cellAt(gridRow.cells, mapped.get('nickname')),
    notes: cellAt(gridRow.cells, mapped.get('notes')),
    tags: cellAt(gridRow.cells, mapped.get('tags')),
  }))
  return { rows, fileErrors }
}
