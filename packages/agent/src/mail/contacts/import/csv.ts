/**
 * RFC-4180 CSV grid parsing for contact import (specs/mail R11): UTF-8 with
 * the byte-order mark stripped, the delimiter auto-detected from the header
 * line (whichever of `,` `\t` `;` `|` occurs most, ties preferring comma,
 * then tab, then semicolon, then pipe; none → comma), quoted cells with `""`
 * escapes and embedded delimiters/line breaks, CR/CRLF/LF row ends, blank
 * rows skipped while still consuming their record number (the header is
 * record 1, data rows number from 2).
 */

import type { ImportGridRow } from './types.js'

const DELIMITER_CANDIDATES = [',', '\t', ';', '|'] as const
const BOM = '﻿'

/** Decodes the bytes as UTF-8 and strips one leading byte-order mark. */
function decodeCsvText(bytes: Uint8Array): string {
  const text = new TextDecoder('utf-8').decode(bytes)
  return text.startsWith(BOM) ? text.slice(1) : text
}

/** R11: the candidate occurring most on the first physical line; ties by candidate order. */
export function detectCsvDelimiter(content: string): string {
  const lineEnd = [content.indexOf('\n'), content.indexOf('\r')]
      .filter((index) => index >= 0)
      .reduce((min, index) => Math.min(min, index), Number.POSITIVE_INFINITY)
  const headerLine = Number.isFinite(lineEnd) ? content.slice(0, lineEnd) : content
  let best = DELIMITER_CANDIDATES[0] as string
  let bestCount = 0
  for (const candidate of DELIMITER_CANDIDATES) {
    const count = headerLine.split(candidate).length - 1
    if (count > bestCount) {
      best = candidate
      bestCount = count
    }
  }
  return best
}

/**
 * Parses the CSV bytes into non-blank grid rows with their record numbers.
 * Quoted cells keep embedded delimiters and line breaks verbatim; a blank
 * row (all cells blank after trimming) is dropped but still advances the
 * record counter, so the data-row numbers stay the source's own.
 */
export function parseCsvGrid(bytes: Uint8Array): ImportGridRow[] {
  const content = decodeCsvText(bytes)
  if (content === '') return []
  const delimiter = detectCsvDelimiter(content)
  const rows: ImportGridRow[] = []

  let cells: string[] = []
  let cell = ''
  let inQuotes = false
  let nextRowNumber = 1

  const finishRow = () => {
    cells.push(cell)
    cell = ''
    const number = nextRowNumber
    nextRowNumber += 1
    const row = cells
    cells = []
    if (row.every((value) => value.trim() === '')) return
    rows.push({ row: number, cells: row })
  }

  for (let index = 0; index < content.length; index += 1) {
    const character = content[index] as string
    if (inQuotes) {
      if (character === '"') {
        if (content[index + 1] === '"') {
          cell += '"'
          index += 1
        } else {
          inQuotes = false
        }
      } else {
        cell += character
      }
    } else if (character === '"') {
      inQuotes = true
    } else if (character === delimiter) {
      cells.push(cell)
      cell = ''
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && content[index + 1] === '\n') index += 1
      finishRow()
    } else {
      cell += character
    }
  }
  if (cell !== '' || cells.length > 0 || inQuotes) finishRow()
  return rows
}
