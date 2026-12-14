/**
 * Row-positioned range rewriting for the write side (specs/excel/SPEC.md
 * 格式保留 table, card R6.2b): clip `<dimension>`, `<mergeCells>`,
 * `<conditionalFormatting>`, `<dataValidations>`, `<autoFilter>` and
 * `<hyperlinks>` of a row transport through the emitted-rows clip, keeping
 * column letters and every other attribute verbatim.
 */

import { openingTagEnd, parseAttrs, topLevelChildren } from './xml.js'

/** Clip the longest run of emitted rows inside `[startRow, endRow]` (card). */
export type Clip = (startRow: number, endRow: number) => [number, number] | null

/** What a rows rewrite hands to the range element handlers. */
export interface RangePlan {
  headerRows: number
  lastOutRow: number
  clip: Clip
  renumber: (row: number) => number | null
}

/** `<dimension ref>` → `A1:<end col><last out row>`; no rows → remove. */
export function rewriteDimension(text: string, lastOutRow: number): string | null {
  if (lastOutRow === 0) return null
  const openEnd = tagEndOf(text)
  if (openEnd === null) return text
  const ref = parseAttrs(text.slice(0, openEnd)).ref
  const range = ref === undefined ? null : parseRef(ref)
  const maxCol = range === null ? 'A' : range.colEnd
  return withAttr(text.slice(0, openEnd), 'ref', `A1:${maxCol}${lastOutRow}`) + text.slice(openEnd)
}

/** Merges ending in the header stay; others clip, one-cell results drop. */
export function rewriteMerges(text: string, clip: Clip, headerRows: number): string | null {
  const opened = openingTagEnd(text, 0, text.length)
  const closeStart = text.lastIndexOf('</mergeCells>')
  if (opened === null || closeStart === -1) return text
  const inner = text.slice(opened.end, closeStart)
  const kept: string[] = []
  for (const child of topLevelChildren(inner, 0, inner.length)) {
    const childText = inner.slice(child.start, child.end)
    const openEnd = tagEndOf(childText)
    if (openEnd === null) {
      kept.push(childText)
      continue
    }
    const ref = parseAttrs(childText.slice(0, openEnd)).ref
    const range = ref === undefined ? null : parseRef(ref)
    if (range === null || range.rowEnd <= headerRows) {
      kept.push(childText)
      continue
    }
    const clipped = clip(range.rowStart, range.rowEnd)
    if (clipped === null) continue
    const columns = colIndexOf(range.colEnd) - colIndexOf(range.colStart) + 1
    if ((clipped[1] - clipped[0] + 1) * columns < 2) continue
    const newRef = `${range.colStart}${clipped[0]}:${range.colEnd}${clipped[1]}`
    kept.push(withAttr(childText.slice(0, openEnd), 'ref', newRef) + childText.slice(openEnd))
  }
  if (kept.length === 0) return null
  return withAttr(text.slice(0, opened.end), 'count', String(kept.length)) + kept.join('') + '</mergeCells>'
}

/** Each sqref range clips separately; the entry drops when none remain. */
export function rewriteConditionalFormatting(text: string, clip: Clip): string | null {
  const openEnd = tagEndOf(text)
  if (openEnd === null) return text
  const sqref = parseAttrs(text.slice(0, openEnd)).sqref
  if (sqref === undefined) return text
  const clipped = clipSqref(sqref, clip)
  if (clipped === null) return null
  return withAttr(text.slice(0, openEnd), 'sqref', clipped) + text.slice(openEnd)
}

/** `count` recomputed over the kept validations; zero → element removed. */
export function rewriteDataValidations(text: string, clip: Clip): string | null {
  const opened = openingTagEnd(text, 0, text.length)
  const closeStart = text.lastIndexOf('</dataValidations>')
  if (opened === null || closeStart === -1) return text
  const inner = text.slice(opened.end, closeStart)
  const kept: string[] = []
  for (const child of topLevelChildren(inner, 0, inner.length)) {
    const childText = inner.slice(child.start, child.end)
    const openEnd = tagEndOf(childText)
    if (openEnd === null) {
      kept.push(childText)
      continue
    }
    const sqref = parseAttrs(childText.slice(0, openEnd)).sqref
    if (sqref === undefined) {
      kept.push(childText)
      continue
    }
    const clipped = clipSqref(sqref, clip)
    if (clipped === null) continue
    kept.push(withAttr(childText.slice(0, openEnd), 'sqref', clipped) + childText.slice(openEnd))
  }
  if (kept.length === 0) return null
  return withAttr(text.slice(0, opened.end), 'count', String(kept.length)) + kept.join('') + '</dataValidations>'
}

/** `[start ≤ h ? start : clipStart, clipEnd]`; null clip removes the filter. */
export function rewriteAutoFilter(text: string, plan: RangePlan): string | null {
  const openEnd = tagEndOf(text)
  if (openEnd === null) return text
  const ref = parseAttrs(text.slice(0, openEnd)).ref
  const range = ref === undefined ? null : parseRef(ref)
  if (ref === undefined || range === null) return text
  const clipped = plan.clip(range.rowStart, range.rowEnd)
  if (clipped === null) return null
  const start = range.rowStart <= plan.headerRows ? range.rowStart : clipped[0]
  const newRef = `${range.colStart}${start}:${range.colEnd}${clipped[1]}`
  return withAttr(text.slice(0, openEnd), 'ref', newRef) + text.slice(openEnd)
}

/**
 * Keep entries whose ref row is a header row or a copied data row (renumbered
 * to its output row); collects the r:ids of every kept entry into `relIds`.
 * A rows sheet with no kept entry loses the whole element.
 */
export function rewriteHyperlinks(
  text: string,
  renumber: ((row: number) => number | null) | null,
  relIds: string[],
): string | null {
  const opened = openingTagEnd(text, 0, text.length)
  if (opened === null) return text
  let inner = ''
  if (!opened.selfClosing) {
    const closeStart = text.lastIndexOf('</hyperlinks>')
    if (closeStart === -1) return text
    inner = text.slice(opened.end, closeStart)
  }
  const kept: string[] = []
  for (const child of topLevelChildren(inner, 0, inner.length)) {
    const childText = inner.slice(child.start, child.end)
    const openEnd = tagEndOf(childText)
    if (openEnd === null) {
      kept.push(childText)
      continue
    }
    const attrs = parseAttrs(childText.slice(0, openEnd))
    const collectId = (): void => {
      const id = attrs['r:id']
      if (id !== undefined) relIds.push(id)
    }
    const range = attrs.ref === undefined ? null : parseRef(attrs.ref)
    if (renumber === null || range === null) {
      kept.push(childText)
      collectId()
      continue
    }
    const mappedStart = renumber(range.rowStart)
    if (mappedStart === null) continue
    const mappedEnd = range.single ? mappedStart : (renumber(range.rowEnd) ?? range.rowEnd)
    const newRef = range.single
      ? `${range.colStart}${mappedStart}`
      : `${range.colStart}${mappedStart}:${range.colEnd}${mappedEnd}`
    kept.push(withAttr(childText.slice(0, openEnd), 'ref', newRef) + childText.slice(openEnd))
    collectId()
  }
  if (kept.length === 0) return null
  const close = opened.selfClosing ? '' : '</hyperlinks>'
  return `${text.slice(0, opened.end)}${kept.join('')}${close}`
}

interface RefRange {
  colStart: string
  rowStart: number
  colEnd: string
  rowEnd: number
  single: boolean
}

const REF_PATTERN = /^([A-Za-z]+)(\d+)(?::([A-Za-z]+)(\d+))?$/

function parseRef(ref: string): RefRange | null {
  const match = REF_PATTERN.exec(ref)
  const colStart = match?.[1]
  const rowStartText = match?.[2]
  const colEndText = match?.[3]
  const rowEndText = match?.[4]
  if (colStart === undefined || rowStartText === undefined) return null
  return {
    colStart,
    rowStart: Number(rowStartText),
    colEnd: colEndText ?? colStart,
    rowEnd: rowEndText === undefined ? Number(rowStartText) : Number(rowEndText),
    single: colEndText === undefined,
  }
}

/** Clip every space-separated range of a sqref; null when none remains. */
function clipSqref(sqref: string, clip: Clip): string | null {
  const kept: string[] = []
  for (const part of sqref.split(/\s+/)) {
    if (part === '') continue
    const range = parseRef(part)
    if (range === null) {
      kept.push(part)
      continue
    }
    const clipped = clip(range.rowStart, range.rowEnd)
    if (clipped === null) continue
    kept.push(
      range.single
        ? `${range.colStart}${clipped[0]}`
        : `${range.colStart}${clipped[0]}:${range.colEnd}${clipped[1]}`,
    )
  }
  return kept.length === 0 ? null : kept.join(' ')
}

function colIndexOf(letters: string): number {
  let index = 0
  for (const char of letters.toUpperCase()) index = index * 26 + (char.charCodeAt(0) - 64)
  return index
}

function tagEndOf(text: string): number | null {
  return openingTagEnd(text, 0, text.length)?.end ?? null
}

/** Set (or, with null, remove) one attribute in an opening tag text. */
function withAttr(openTag: string, attr: string, value: string | null): string {
  const pattern = new RegExp(`\\s${attr}="[^"]*"`)
  if (value === null) return openTag.replace(pattern, '')
  return openTag.replace(pattern, ` ${attr}="${value}"`)
}
