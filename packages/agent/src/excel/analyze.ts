/**
 * Workbook analysis (specs/excel/SPEC.md R7, example E1, card R6.2a): every
 * sheet in workbook order with row 1's cells as `{index, header}` columns and
 * its row count. Read-only; bytes arrive through the injected `FsPort`.
 */

import type { FsPort } from '@infinia/v2-protocol'

import { openWorkbook, type OpenedWorkbook } from './workbook.js'
import { cellText, parseSheet, rowCountOf, sheetXmlOf, type CellRenderContext } from './sheet.js'

/** Analysis result: workbook order preserved (R7). */
export interface AnalyzeResult {
  source: string
  sheets: { name: string; columns: { index: number; header: string }[]; rowCount: number }[]
}

/** Build the cell render context of an opened workbook. */
function renderContextOf(workbook: OpenedWorkbook): CellRenderContext {
  return {
    sharedStrings: workbook.sharedStrings,
    styleNumFmtIds: workbook.styleNumFmtIds,
    numFmtCodes: workbook.numFmtCodes,
    date1904: workbook.date1904,
  }
}

/**
 * Analyze the workbook at `path` (R7): per sheet, row 1's cells in column
 * order become the columns (empty headers included, `header: ''`); a sheet
 * without row 1 has no columns.
 */
export async function analyzeWorkbook(fs: FsPort, root: string, path: string): Promise<AnalyzeResult> {
  const workbook = await openWorkbook(fs, root, path)
  const context = renderContextOf(workbook)
  const sheets = workbook.sheets.map((ref) => {
    const layout = parseSheet(sheetXmlOf(workbook.parts, ref.target))
    const headerCells = layout.rows.find((row) => row.number === 1)?.cells ?? []
    const columns = [...headerCells]
      .sort((a, b) => a.column - b.column)
      .map((cell) => ({ index: cell.column, header: cellText(cell, context) }))
    return { name: ref.name, columns, rowCount: rowCountOf(layout) }
  })
  return { source: workbook.source, sheets }
}
