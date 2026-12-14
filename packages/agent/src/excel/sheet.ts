/**
 * Sheet walking (specs/excel/SPEC.md R10/R11/R12, card R6.2a): scan
 * `<sheetData>` for `<row>` elements, parse each cell's stored shape, render
 * its display text (strings, booleans, errors, numbers through their number
 * format) and decide which rows are data rows. Each row keeps its source XML
 * text for the write side (card R6.2b).
 */

import { ExcelError } from './error.js'
import { classifyNumberFormat, renderSerial } from './dates.js'
import { partText } from './zip.js'
import { decodeXml, findElement, scanElements, textOfTags, type XmlElement } from './xml.js'

/** What a sheet needs to render cell display text (R10/R11). */
export interface CellRenderContext {
  sharedStrings: string[]
  styleNumFmtIds: number[]
  numFmtCodes: Map<number, string>
  date1904: boolean
}

/** One parsed `<c>` element. */
export interface ParsedCell {
  /** 0-based column index, from the `r` reference (implicit counter fallback). */
  column: number
  /** Raw `t` attribute (`s`, `inlineStr`, `str`, `b`, `e`, `n`, or absent). */
  type?: string
  /** `s` style attribute, indexing `<cellXfs>` (R11). */
  style?: number
  /** Raw (undecoded) `<v>` inner text. */
  value?: string
  /** Concatenated `<t>` texts of the `<is>` inline string. */
  inline?: string
  /** The cell carries an `<f>` element (any content). */
  formula: boolean
}

/** One parsed `<row>` element. */
export interface ParsedRow {
  /** 1-based source row number (`r` attribute; previous + 1 when missing). */
  number: number
  /** Full `<row …>…</row>` source text (R16 row transport, card R6.2b). */
  xml: string
  cells: ParsedCell[]
}

/** One parsed worksheet: its rows and the highest declared row number. */
export interface ParsedSheet {
  /** Highest declared row number (0 when the sheet has no rows). */
  lastRowNumber: number
  rows: ParsedRow[]
}

/** Parse a worksheet's XML into rows and cells. */
export function parseSheet(xml: string): ParsedSheet {
  const sheetData = findElement(xml, 'sheetData')
  if (sheetData === undefined) return { lastRowNumber: 0, rows: [] }
  const inner = sheetData.inner
  const rows: ParsedRow[] = []
  let previousNumber = 0
  let lastRowNumber = 0
  for (const element of scanElements(inner, 'row', 0, inner.length)) {
    const row = parseRow(element, previousNumber)
    previousNumber = row.number
    if (row.number > lastRowNumber) lastRowNumber = row.number
    rows.push(row)
  }
  return { lastRowNumber, rows }
}

/** Parse one `<row>` element (its `r` attribute defaults to previous + 1). */
function parseRow(element: XmlElement, previousNumber: number): ParsedRow {
  const rawNumber = element.attrs.r
  const number =
    rawNumber !== undefined && /^\d+$/.test(rawNumber) ? Number(rawNumber) : previousNumber + 1
  return { number, xml: element.text, cells: parseCells(element.inner) }
}

/** Parse the `<c>` elements of a row inner, in document order. */
function parseCells(inner: string): ParsedCell[] {
  const cells: ParsedCell[] = []
  let nextColumn = 0
  for (const element of scanElements(inner, 'c', 0, inner.length)) {
    const fromRef = element.attrs.r === undefined ? undefined : columnIndexOfRef(element.attrs.r)
    const column = fromRef ?? nextColumn
    nextColumn = column + 1
    cells.push(parseCell(element, column))
  }
  return cells
}

/** `B2` → column index 1; undefined when the reference has no letter part. */
export function columnIndexOfRef(ref: string): number | undefined {
  const match = /^([A-Za-z]+)\d+$/.exec(ref)
  const letters = match?.[1]
  if (letters === undefined) return undefined
  let index = 0
  for (const char of letters.toUpperCase()) index = index * 26 + (char.charCodeAt(0) - 64)
  return index - 1
}

function parseCell(element: XmlElement, column: number): ParsedCell {
  const inner = element.inner
  const value = findElement(inner, 'v')
  const is = findElement(inner, 'is')
  const style = element.attrs.s
  const cell: ParsedCell = { column, formula: findElement(inner, 'f') !== undefined }
  if (element.attrs.t !== undefined) cell.type = element.attrs.t
  if (style !== undefined) cell.style = Number(style)
  if (value !== undefined) cell.value = value.inner
  if (is !== undefined) cell.inline = textOfTags(is.inner, 0, is.inner.length)
  return cell
}

/**
 * Display text of a cell (R10): shared/inline strings verbatim, booleans as
 * `TRUE`/`FALSE`, errors as literals, formulas through their cached value,
 * numbers through their number format — a date/time format renders the serial
 * as a date string (R11), anything else as the shortest round-trip number.
 */
export function cellText(cell: ParsedCell, context: CellRenderContext): string {
  switch (cell.type) {
    case 's': {
      const index = Number(cell.value)
      if (!Number.isInteger(index) || index < 0) return ''
      return context.sharedStrings[index] ?? ''
    }
    case 'inlineStr':
      return cell.inline ?? ''
    case 'str':
    case 'e':
      return cell.value === undefined ? '' : decodeXml(cell.value)
    case 'b':
      return cell.value === '0' ? 'FALSE' : 'TRUE'
    default: {
      // No `t` or `t="n"`: a number, rendered through its number format (R11).
      const raw = cell.value
      if (raw === undefined || raw === '') return ''
      const serial = Number(raw)
      if (!Number.isFinite(serial)) return ''
      const numFmtId =
        cell.style === undefined ? 0 : (context.styleNumFmtIds[cell.style] ?? 0)
      const classification = classifyNumberFormat(numFmtId, context.numFmtCodes)
      if (classification.kind === 'number') return String(serial)
      return renderSerial(serial, classification, context.date1904)
    }
  }
}

/**
 * A cell carries content when it has a `<v>` with non-empty text, a `<t>`
 * with non-empty text (inline string), or an `<f>` element (R12).
 */
export function cellHasContent(cell: ParsedCell): boolean {
  if (cell.formula) return true
  if (cell.inline !== undefined && cell.inline !== '') return true
  return cell.value !== undefined && cell.value !== ''
}

/**
 * A row is a data row iff its number is past the header area and it has at
 * least one content-bearing cell (R12); wholly empty rows never reach output.
 */
export function isDataRow(row: ParsedRow, headerRows: number): boolean {
  return row.number > headerRows && row.cells.some(cellHasContent)
}

/** SheetInfo rowCount: rows after row 1, empty rows included (card R6.2a). */
export function rowCountOf(sheet: ParsedSheet): number {
  return Math.max(0, sheet.lastRowNumber - 1)
}

/** Sheet part text or a `NOT_A_WORKBOOK` error for a broken package. */
export function sheetXmlOf(parts: Record<string, Uint8Array>, target: string): string {
  const xml = partText(parts, target)
  if (xml === undefined) {
    throw new ExcelError('NOT_A_WORKBOOK', `missing worksheet part: ${target}`)
  }
  return xml
}
