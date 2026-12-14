/**
 * Worksheet XML rewrite for the write side (specs/excel/SPEC.md R16–R20 and
 * the 格式保留 table, card R6.2b): the source sheet text is transformed in
 * place — object parts are dropped (R20), formulas stripped (R17), and for a
 * row transport the header rows are kept verbatim while data rows are
 * renumbered (R16) and every row-positioned range clipped (R12). The range
 * element handlers live in sheet-ranges.ts.
 */

import { ExcelError } from './error.js'
import { mapElements, rewriteRowXml } from './row-rewrite.js'

/** Every generated output part starts with this declaration (card R6.2b). */
const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
import {
  rewriteAutoFilter,
  rewriteConditionalFormatting,
  rewriteDataValidations,
  rewriteDimension,
  rewriteHyperlinks,
  rewriteMerges,
  type RangePlan,
} from './sheet-ranges.js'
import { parseSheet, type ParsedSheet } from './sheet.js'
import { openingTagEnd, topLevelChildren, type ChildSpan } from './xml.js'

/** Result of rewriting one source sheet for an output file. */
export interface RewrittenSheet {
  xml: string
  /** Ids of kept hyperlinks that carry an r:id (drives the sheet rels part). */
  hyperlinkRelIds: string[]
}

/** Elements dropped from every output sheet, with their relationships (R20). */
const REMOVED_ELEMENTS = new Set([
  'drawing',
  'legacyDrawing',
  'legacyDrawingHF',
  'picture',
  'tableParts',
  'extLst',
])

/** One emitted output row and the source row its XML came from. */
interface EmittedRow {
  out: number
  src: number
}

/** Emitted rows, the clip and the renumber map of a rows rewrite. */
interface RowsPlan extends RangePlan {
  parsed: ParsedSheet
  dataRows: number[]
  rows: EmittedRow[]
}

/** Whole copy: everything verbatim except removed elements and formulas. */
export function rewriteWholeSheet(sourceXml: string): RewrittenSheet {
  return rewriteSheetXml(sourceXml, null)
}

/** Row transport: header rows verbatim, data rows renumbered, ranges clipped. */
export function rewriteRowsSheet(
  sourceXml: string,
  headerRows: number,
  dataRows: number[],
): RewrittenSheet {
  return rewriteSheetXml(sourceXml, planRows(parseSheet(sourceXml), headerRows, dataRows))
}

function planRows(parsed: ParsedSheet, headerRows: number, dataRows: number[]): RowsPlan {
  const present = new Set(parsed.rows.map((row) => row.number))
  const rows: EmittedRow[] = []
  const dataRowOut = new Map<number, number>()
  for (const row of parsed.rows) {
    if (row.number <= headerRows) rows.push({ out: row.number, src: row.number })
  }
  dataRows.forEach((src, index) => {
    if (!present.has(src)) return
    const out = headerRows + 1 + index
    rows.push({ out, src })
    dataRowOut.set(src, out)
  })
  const last = rows[rows.length - 1]
  return {
    parsed,
    headerRows,
    dataRows,
    rows,
    lastOutRow: last === undefined ? 0 : last.out,
    clip: (startRow, endRow) => clipRows(rows, startRow, endRow),
    renumber: (row) => (row <= headerRows ? row : (dataRowOut.get(row) ?? null)),
  }
}

function rewriteSheetXml(sourceXml: string, plan: RowsPlan | null): RewrittenSheet {
  const openStart = sourceXml.indexOf('<worksheet')
  const opened = openStart === -1 ? null : openingTagEnd(sourceXml, openStart, sourceXml.length)
  const closeStart = sourceXml.lastIndexOf('</worksheet>')
  if (openStart === -1 || opened === null || closeStart === -1) {
    throw new ExcelError('NOT_A_WORKBOOK', 'worksheet part has no worksheet element')
  }
  const relIds: string[] = []
  let dropSortState = false
  let content = ''
  for (const child of topLevelChildren(sourceXml, opened.end, closeStart)) {
    const text = sourceXml.slice(child.start, child.end)
    if (REMOVED_ELEMENTS.has(child.name)) continue
    if (child.name === 'sheetData') {
      content += plan === null ? wholeSheetData(text) : rowsSheetData(text, plan)
      continue
    }
    if (plan === null) {
      if (child.name === 'hyperlinks') {
        const kept = rewriteHyperlinks(text, null, relIds)
        if (kept !== null) content += kept
        continue
      }
      content += text
      continue
    }
    if (child.name === 'autoFilter' && rewriteAutoFilter(text, plan) === null) dropSortState = true
    if (child.name === 'sortState' && dropSortState) continue
    const rewritten = rewriteRangeElement(child.name, text, plan, relIds)
    if (rewritten !== null) content += rewritten
  }
  return {
    xml: `${XML_DECLARATION}${sourceXml.slice(openStart, opened.end)}${content}</worksheet>`,
    hyperlinkRelIds: relIds,
  }
}

/** One range-positioned element of a rows sheet, rewritten or dropped. */
function rewriteRangeElement(
  name: string,
  text: string,
  plan: RowsPlan,
  relIds: string[],
): string | null {
  switch (name) {
    case 'dimension':
      return rewriteDimension(text, plan.lastOutRow)
    case 'mergeCells':
      return rewriteMerges(text, plan.clip, plan.headerRows)
    case 'conditionalFormatting':
      return rewriteConditionalFormatting(text, plan.clip)
    case 'dataValidations':
      return rewriteDataValidations(text, plan.clip)
    case 'autoFilter':
      return rewriteAutoFilter(text, plan)
    case 'hyperlinks':
      return rewriteHyperlinks(text, plan.renumber, relIds)
    default:
      return text
  }
}

/** Longest run of consecutive emitted rows whose source rows lie in range. */
function clipRows(rows: EmittedRow[], startRow: number, endRow: number): [number, number] | null {
  let bestStart = 0
  let bestLength = 0
  let runStart = -1
  let runLength = 0
  let previousOut = 0
  for (const row of rows) {
    const inRange = row.src >= startRow && row.src <= endRow
    const consecutive = runStart !== -1 && row.out === previousOut + 1
    if (!inRange) {
      runStart = -1
      runLength = 0
    } else if (consecutive) {
      runLength += 1
    } else {
      runStart = row.out
      runLength = 1
    }
    if (runLength > bestLength && runStart !== -1) {
      bestStart = runStart
      bestLength = runLength
    }
    previousOut = row.out
  }
  return bestLength === 0 ? null : [bestStart, bestStart + bestLength - 1]
}

/** `<sheetData>` of a whole copy: every row formula-stripped, order intact. */
function wholeSheetData(text: string): string {
  const opened = openingTagEnd(text, 0, text.length)
  const closeStart = text.lastIndexOf('</sheetData>')
  if (opened === null || closeStart === -1) return text
  const inner = mapElements(text.slice(opened.end, closeStart), 'row', (row) => rewriteRowXml(row, null))
  return `<sheetData>${inner}</sheetData>`
}

/** `<sheetData>` of a row transport (R16): header verbatim, data renumbered. */
function rowsSheetData(text: string, plan: RowsPlan): string {
  const byNumber = new Map(plan.parsed.rows.map((row) => [row.number, row]))
  const parts: string[] = []
  for (const row of plan.parsed.rows) {
    if (row.number <= plan.headerRows) parts.push(rewriteRowXml(row.xml, null))
  }
  plan.dataRows.forEach((src, index) => {
    const row = byNumber.get(src)
    if (row === undefined) return
    parts.push(rewriteRowXml(row.xml, plan.renumber(src) ?? plan.headerRows + 1 + index))
  })
  return `<sheetData>${parts.join('')}</sheetData>`
}
