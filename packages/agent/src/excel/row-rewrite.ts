/**
 * Row-level XML rewriting for the write side (specs/excel/SPEC.md R16/R17,
 * card R6.2b): walk `<row>`/`<c>` elements as text, renumber row and cell
 * references, and strip `<f>` formula elements — a cell that keeps neither
 * `<v>` nor `<is>` becomes an empty styled cell without its `t` attribute.
 * Index-of scanning only, no backtracking patterns.
 */

import { openingTagEnd } from './xml.js'

/** First `<tag` element opener at/after `from` with a tag-name boundary. */
function indexOfElement(text: string, tag: string, from: number): number {
  const pattern = `<${tag}`
  let at = from
  for (;;) {
    const start = text.indexOf(pattern, at)
    if (start === -1) return -1
    const next = text[start + pattern.length]
    if (next === undefined || next === '>' || next === '/' || /\s/.test(next)) return start
    at = start + 1
  }
}

/** Whether `text` contains a `<tag …>` child element. */
function hasChildElement(text: string, tag: string): boolean {
  return indexOfElement(text, tag, 0) !== -1
}

/**
 * Map every direct `tag` child element of `inner` through `fn`, keeping the
 * text between the elements verbatim. Truncated input is returned unchanged
 * from the last complete element.
 */
export function mapElements(inner: string, tag: string, fn: (element: string) => string): string {
  let out = ''
  let index = 0
  for (;;) {
    const start = indexOfElement(inner, tag, index)
    if (start === -1) return out + inner.slice(index)
    const opened = openingTagEnd(inner, start, inner.length)
    if (opened === null) return out + inner.slice(index)
    let end: number
    if (opened.selfClosing) {
      end = opened.end
    } else {
      const closeStart = inner.indexOf(`</${tag}>`, opened.end)
      if (closeStart === -1) return out + inner.slice(index)
      end = closeStart + tag.length + 3
    }
    out += inner.slice(index, start) + fn(inner.slice(start, end))
    index = end
  }
}

/** Remove the first `<f …>…</f>` / `<f …/>` element of a cell inner. */
function stripFormula(inner: string): string {
  const start = indexOfElement(inner, 'f', 0)
  if (start === -1) return inner
  const opened = openingTagEnd(inner, start, inner.length)
  if (opened === null) return inner
  if (opened.selfClosing) return inner.slice(0, start) + inner.slice(opened.end)
  const closeStart = inner.indexOf('</f>', opened.end)
  if (closeStart === -1) return inner
  return inner.slice(0, start) + inner.slice(closeStart + 4)
}

/**
 * Remove every `<v>` element whose content is empty or blank (`<v/>`,
 * `<v />`, `<v></v>`, whitespace-only) — some generators write an empty
 * cached value, which output cells must never carry.
 */
function stripEmptyValues(inner: string): string {
  return mapElements(inner, 'v', (element) => {
    const opened = openingTagEnd(element, 0, element.length)
    if (opened === null) return element
    if (opened.selfClosing) return ''
    const closeStart = element.lastIndexOf('</v>')
    if (closeStart === -1) return element
    return element.slice(opened.end, closeStart).trim() === '' ? '' : element
  })
}

/** Rewrite one `<c …>…</c>` element: renumber and strip its formula (R17). */
function rewriteCell(cellXml: string, newNumber: number | null): string {
  const opened = openingTagEnd(cellXml, 0, cellXml.length)
  if (opened === null) return cellXml
  let openTag = cellXml.slice(0, opened.end)
  if (newNumber !== null) {
    openTag = openTag.replace(/\sr="([A-Za-z]+)(\d+)"/, (_match, letters: string) => ` r="${letters}${newNumber}"`)
  }
  if (opened.selfClosing) return openTag
  const closeStart = cellXml.lastIndexOf('</c>')
  if (closeStart === -1) return cellXml
  let inner = stripFormula(cellXml.slice(opened.end, closeStart))
  inner = stripEmptyValues(inner)
  // The `t` rule decides on the post-strip inner: a non-empty `<v>` or an
  // `<is>` keeps it, anything else loses it.
  if (!hasChildElement(inner, 'v') && !hasChildElement(inner, 'is')) {
    openTag = openTag.replace(/\st="[^"]*"/, '')
  }
  // A cell emptied by the formula strip collapses to the self-closing form.
  if (inner === '') return `${openTag.slice(0, -1)}/>`
  return `${openTag}${inner}</c>`
}

/**
 * Rewrite one `<row …>…</row>` element text (R16/R17): with `newNumber` the
 * row and all its cell references are renumbered; every cell's `<f>` is
 * removed, leaving cached `<v>`/`<is>` content untouched.
 */
export function rewriteRowXml(rowXml: string, newNumber: number | null): string {
  const opened = openingTagEnd(rowXml, 0, rowXml.length)
  if (opened === null) return rowXml
  let openTag = rowXml.slice(0, opened.end)
  if (newNumber !== null) openTag = openTag.replace(/\sr="\d+"/, ` r="${newNumber}"`)
  if (opened.selfClosing) return openTag
  const closeStart = rowXml.lastIndexOf('</row>')
  if (closeStart === -1) return rowXml
  const inner = mapElements(rowXml.slice(opened.end, closeStart), 'c', (cell) => rewriteCell(cell, newNumber))
  return `${openTag}${inner}</row>`
}
