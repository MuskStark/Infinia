/**
 * Split planning (specs/excel/SPEC.md R4/R5/R8/R12/R14/R15, cards R6.2a/R8.1):
 * validate the plan, open the workbook, resolve sheets and columns, then
 * build the output files — one per selected sheet, per column key, per merged
 * rule key, or one per whole-rule sheet, with copyAll sheets appended
 * everywhere. Read-only: writing is card R6.2b; `estimateFromPlan` reuses the
 * same plan.
 */

import type { FsPort } from '@infinia/v2-protocol'

import { ExcelError } from './error.js'
import { openWorkbook, type OpenedWorkbook } from './workbook.js'
import {
  cellText,
  isDataRow,
  parseSheet,
  rowCountOf,
  sheetXmlOf,
  type CellRenderContext,
  type ParsedSheet,
} from './sheet.js'
import { groupKey } from './keys.js'
import { buildFileName, sanitiseSegment, sourceBaseName } from './names.js'
import { validatePlan } from './validate.js'

/** Static sheet facts: rows after row 1, empty rows included. */
export interface SheetInfo {
  name: string
  rowCount: number
}

/** One output sheet: a whole source copy or header rows plus picked rows. */
export type OutputSheet =
  | { kind: 'whole'; source: string }
  | { kind: 'rows'; source: string; headerRows: number; dataRows: number[] }

/** One planned output file. */
export interface OutputFile {
  name: string
  sheets: OutputSheet[]
}

/** The full plan result: files (sorted by name) plus per-sheet facts. */
export interface SplitPlan {
  source: string
  sourceBase: string
  filePrefix: string
  files: OutputFile[]
  sheets: Record<string, SheetInfo>
}

/** Size preview of a planned split (R19). */
export interface EstimateResult {
  fileCount: number
  files: { name: string; sheetCount: number; rows: number }[]
  truncated: boolean
}

/** R6: data-row cap per sheet that the plan will split. */
const ROW_LIMIT = 500_000
/** R19: the estimate lists at most 500 files, `truncated` when cut. */
const ESTIMATE_LIST_LIMIT = 500

/** Build the cell render context of an opened workbook. */
function renderContextOf(workbook: OpenedWorkbook): CellRenderContext {
  return {
    sharedStrings: workbook.sharedStrings,
    styleNumFmtIds: workbook.styleNumFmtIds,
    numFmtCodes: workbook.numFmtCodes,
    date1904: workbook.date1904,
  }
}

/** All workbook sheets parsed, plus their static facts. */
function parseAllSheets(workbook: OpenedWorkbook): {
  info: Record<string, SheetInfo>
  layouts: Map<string, ParsedSheet>
} {
  const info: Record<string, SheetInfo> = {}
  const layouts = new Map<string, ParsedSheet>()
  for (const ref of workbook.sheets) {
    const layout = parseSheet(sheetXmlOf(workbook.parts, ref.target))
    layouts.set(ref.name, layout)
    info[ref.name] = { name: ref.name, rowCount: rowCountOf(layout) }
  }
  return { info, layouts }
}

function requireSheet(info: Record<string, SheetInfo>, name: string): SheetInfo {
  const sheet = info[name]
  if (sheet === undefined) {
    throw new ExcelError('UNKNOWN_SHEET', `sheet not found: ${name}`, { sheet: name })
  }
  return sheet
}

/** R6: a sheet the plan splits may not exceed the 500 000 data-row cap. */
function assertRowLimit(sheet: SheetInfo): void {
  if (sheet.rowCount > ROW_LIMIT) {
    throw new ExcelError(
      'ROW_LIMIT_EXCEEDED',
      `sheet ${sheet.name} has ${sheet.rowCount} data rows over the ${ROW_LIMIT} limit`,
      { sheet: sheet.name },
    )
  }
}

/** Resolve a plan column against a header row (R8). */
function resolveColumn(
  layouts: Map<string, ParsedSheet>,
  context: CellRenderContext,
  sheetName: string,
  column: number | string,
  headerRow: number,
): number {
  const layout = layouts.get(sheetName)
  if (layout === undefined) {
    throw new ExcelError('UNKNOWN_SHEET', `sheet not found: ${sheetName}`, { sheet: sheetName })
  }
  const headerCells = layout.rows.find((row) => row.number === headerRow)?.cells ?? []
  if (typeof column === 'number') {
    if (column >= headerCells.length) {
      throw new ExcelError(
        'UNKNOWN_COLUMN',
        `column index ${column} is outside the ${headerCells.length}-cell header row of sheet ${sheetName}`,
      )
    }
    return column
  }
  const wanted = column.trim()
  const matches: number[] = []
  for (const cell of headerCells) {
    if (cellText(cell, context).trim() === wanted) matches.push(cell.column)
  }
  if (matches.length === 0) {
    throw new ExcelError(
      'UNKNOWN_COLUMN',
      `no header cell equals "${column}" in sheet ${sheetName}`,
    )
  }
  if (matches.length > 1) {
    throw new ExcelError(
      'AMBIGUOUS_COLUMN',
      `header "${column}" matches several columns of sheet ${sheetName}`,
      { matches },
    )
  }
  return matches[0] ?? 0
}

/** Draft of one output file while rules accumulate its sheets. */
interface FileDraft {
  name: string
  sheetOrder: string[]
  rowSheets: Map<string, { headerRows: number; dataRows: number[] }>
  wholeSheets: string[]
}

/** Merge two ascending row lists. */
function mergeAscending(current: number[], addition: number[]): number[] {
  return [...current, ...addition].sort((a, b) => a - b)
}

/**
 * Plan a split (R13/R14/R15): validate, open, then build the output files.
 * Unknown sheet names anywhere are `UNKNOWN_SHEET`; over-limit sheets are
 * `ROW_LIMIT_EXCEEDED`; column resolution follows R8.
 */
export async function planSplit(fs: FsPort, root: string, plan: unknown): Promise<SplitPlan> {
  const validated = validatePlan(plan)
  const workbook = await openWorkbook(fs, root, validated.source)
  const context = renderContextOf(workbook)
  const { info, layouts } = parseAllSheets(workbook)
  // An absent prefix contributes no segment at all (R4), so '' stays ''.
  const prefix = validated.filePrefix === '' ? '' : sanitiseSegment(validated.filePrefix, 80)
  const base = sourceBaseName(validated.source)
  const fileName = (key: string): string => buildFileName(prefix, `${base}_${sanitiseSegment(key, 120)}`)
  const drafts = new Map<string, FileDraft>()
  const draftOf = (name: string): FileDraft => {
    const existing = drafts.get(name)
    if (existing !== undefined) return existing
    const draft: FileDraft = { name, sheetOrder: [], rowSheets: new Map(), wholeSheets: [] }
    drafts.set(name, draft)
    return draft
  }
  const addRows = (draft: FileDraft, sheetName: string, headerRows: number, rows: number[]): void => {
    const existing = draft.rowSheets.get(sheetName)
    if (existing === undefined) {
      draft.sheetOrder.push(sheetName)
      draft.rowSheets.set(sheetName, { headerRows, dataRows: rows })
    } else {
      existing.dataRows = mergeAscending(existing.dataRows, rows)
    }
  }

  if (validated.by.mode === 'sheet') {
    const names =
      validated.by.sheets.length === 0 ? workbook.sheets.map((ref) => ref.name) : validated.by.sheets
    for (const name of names) assertRowLimit(requireSheet(info, name))
    for (const name of names) {
      const draft = draftOf(buildFileName(prefix, sanitiseSegment(name, 120)))
      if (!draft.wholeSheets.includes(name)) draft.wholeSheets.push(name)
    }
  } else if (validated.by.mode === 'column') {
    const sheetName = validated.by.sheet
    assertRowLimit(requireSheet(info, sheetName))
    const columnIndex = resolveColumn(layouts, context, sheetName, validated.by.column, 1)
    const layout = layouts.get(sheetName)
    if (layout !== undefined) {
      for (const [key, rows] of groupRows(layout, context, columnIndex, 1)) {
        addRows(draftOf(fileName(key)), sheetName, 1, rows)
      }
    }
  } else {
    for (const rule of validated.by.rules) {
      assertRowLimit(requireSheet(info, rule.sheet))
      const columnIndex = resolveColumn(layouts, context, rule.sheet, rule.column, rule.headerRow)
      const layout = layouts.get(rule.sheet)
      if (layout === undefined) continue
      for (const [key, rows] of groupRows(layout, context, columnIndex, rule.headerRow)) {
        addRows(draftOf(fileName(key)), rule.sheet, rule.headerRow, rows)
      }
    }
    // Each whole rule yields one file named after the sheet (R15/R4), the same
    // name `sheet` mode gives it — so colliding cleaned names share a draft,
    // and a whole sheet may join a `<source>_<key>` file (rows first, whole after).
    for (const name of validated.by.whole) {
      assertRowLimit(requireSheet(info, name))
      const draft = draftOf(buildFileName(prefix, sanitiseSegment(name, 120)))
      if (!draft.wholeSheets.includes(name)) draft.wholeSheets.push(name)
    }
    for (const name of validated.by.copyAll) {
      assertRowLimit(requireSheet(info, name))
      for (const draft of drafts.values()) {
        if (!draft.sheetOrder.includes(name) && !draft.wholeSheets.includes(name)) {
          draft.wholeSheets.push(name)
        }
      }
    }
  }

  const files: OutputFile[] = [...drafts.values()].map((draft) => ({
    name: draft.name,
    sheets: [
      ...draft.sheetOrder.map((name): OutputSheet => {
        const rows = draft.rowSheets.get(name)
        return {
          kind: 'rows',
          source: name,
          headerRows: rows?.headerRows ?? 1,
          dataRows: rows?.dataRows ?? [],
        }
      }),
      ...draft.wholeSheets.map((name): OutputSheet => ({ kind: 'whole', source: name })),
    ],
  }))
  files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  return { source: workbook.source, sourceBase: base, filePrefix: validated.filePrefix, files, sheets: info }
}

/** Group a sheet's data rows by split-column key, first seen first (R9/R12). */
function groupRows(
  layout: ParsedSheet,
  context: CellRenderContext,
  columnIndex: number,
  headerRows: number,
): Map<string, number[]> {
  const groups = new Map<string, number[]>()
  for (const row of layout.rows) {
    if (!isDataRow(row, headerRows)) continue
    const cell = row.cells.find((candidate) => candidate.column === columnIndex)
    const key = groupKey(cell === undefined ? '' : cellText(cell, context))
    const rows = groups.get(key)
    if (rows === undefined) groups.set(key, [row.number])
    else rows.push(row.number)
  }
  return groups
}

/**
 * Size preview of a plan (R19): exact `fileCount`, per-file sheet and row
 * counts in file-name order, at most 500 entries listed.
 */
export function estimateFromPlan(plan: SplitPlan): EstimateResult {
  const sorted = [...plan.files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const files = sorted.slice(0, ESTIMATE_LIST_LIMIT).map((file) => ({
    name: file.name,
    sheetCount: file.sheets.length,
    rows: file.sheets.reduce((sum, sheet) => {
      if (sheet.kind === 'rows') return sum + sheet.dataRows.length
      return sum + (plan.sheets[sheet.source]?.rowCount ?? 0)
    }, 0),
  }))
  return { fileCount: sorted.length, files, truncated: sorted.length > files.length }
}
