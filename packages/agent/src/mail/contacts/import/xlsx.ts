/**
 * Workbook grid reading for contact import (specs/mail R10): the FIRST
 * worksheet only, every cell rendered as its display text through the excel
 * engine (shared/inline strings verbatim, numbers through their number
 * format), spreadsheet row numbers preserved, blank rows skipped. Extra
 * sheets produce the single informational row-0 note (digest §8). Bytes in,
 * grid out — the file itself is read by the caller through its `FsPort`.
 */

import { ExcelError } from '../../../excel/error.js'
import { parseWorkbookParts } from '../../../excel/workbook.js'
import { unzipWorkbook } from '../../../excel/zip.js'
import { cellText, parseSheet, sheetXmlOf } from '../../../excel/sheet.js'
import type { CellRenderContext, ParsedRow } from '../../../excel/sheet.js'
import { ImportFileError, type ImportGridRow, type ImportRowError } from './types.js'

export interface XlsxGridResult {
  rows: ImportGridRow[]
  /** Names of the sheets after the first (the row-0 informational note, R10). */
  ignoredSheetNames: string[]
}

function readFailure(fileName: string): ImportFileError {
  return new ImportFileError('READ_FAILED', `Could not read Excel file: ${fileName}`)
}

/** Renders one parsed row's cells into a dense display-text array. */
function rowCells(parsedRow: ParsedRow, context: CellRenderContext): string[] {
  let highest = -1
  const sparse: string[] = []
  for (const cell of parsedRow.cells) {
    sparse[cell.column] = cellText(cell, context)
    if (cell.column > highest) highest = cell.column
  }
  const dense: string[] = []
  for (let index = 0; index <= highest; index += 1) dense.push(sparse[index] ?? '')
  return dense
}

/**
 * Reads the first worksheet of the workbook bytes (R10). A package the excel
 * engine cannot open (bad zip, no workbook part, no sheets) raises the
 * single `READ_FAILED` abort; extra sheets are reported, not read.
 */
export function parseXlsxGrid(bytes: Uint8Array, fileName: string): XlsxGridResult {
  let parts: Record<string, Uint8Array>
  let firstTarget: string
  let ignoredSheetNames: string[]
  let context: CellRenderContext
  try {
    const workbook = parseWorkbookParts(fileName, unzipWorkbook(bytes))
    const first = workbook.sheets[0]
    if (first === undefined) throw readFailure(fileName)
    firstTarget = first.target
    ignoredSheetNames = workbook.sheets.slice(1).map((sheet) => sheet.name)
    context = {
      sharedStrings: workbook.sharedStrings,
      styleNumFmtIds: workbook.styleNumFmtIds,
      numFmtCodes: workbook.numFmtCodes,
      date1904: workbook.date1904,
    }
    parts = workbook.parts
  } catch (error) {
    if (error instanceof ImportFileError) throw error
    throw readFailure(fileName)
  }

  let sheet
  try {
    sheet = parseSheet(sheetXmlOf(parts, firstTarget))
  } catch (error) {
    if (error instanceof ExcelError) throw readFailure(fileName)
    throw error
  }

  const rows: ImportGridRow[] = []
  for (const parsedRow of sheet.rows) {
    const cells = rowCells(parsedRow, context)
    if (cells.every((value) => value.trim() === '')) continue
    rows.push({ row: parsedRow.number, cells })
  }
  return { rows, ignoredSheetNames }
}

/** The informational row-0 note for the ignored sheets (digest §8 wording). */
export function ignoredSheetsError(ignoredSheetNames: readonly string[]): ImportRowError {
  return {
    row: 0,
    message: `Import used the first sheet; ignored: ${ignoredSheetNames.join(', ')}`,
  }
}
