/**
 * Output package assembly (specs/excel/SPEC.md R20/R21 and the 格式保留
 * table, card R6.2b): one zip per planned output file — rebuilt workbook,
 * relationships and content types, source styles/shared strings/theme byte
 * for byte, rewritten worksheets, and sheet rels carrying exactly the kept
 * hyperlink relationships. Parts the spec drops are never copied.
 */

import { strToU8, zipSync } from 'fflate'

import { ExcelError } from './error.js'
import { rewriteRowsSheet, rewriteWholeSheet } from './sheet-rewrite.js'
import { partText, type ZipParts } from './zip.js'
import type { OutputFile } from './split.js'
import type { OpenedWorkbook } from './workbook.js'
import { scanElements } from './xml.js'

const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const PKG_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const OD_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const CT = {
  sheet: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
  worksheet: 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml',
  styles: 'application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml',
  sharedStrings: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml',
  theme: 'application/vnd.openxmlformats-officedocument.theme+xml',
}

/** Escape attribute text (sheet names) for the rebuilt workbook part. */
function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** Rels part path of a worksheet part (`xl/worksheets/sheet1.xml` → …). */
function sheetRelsPath(target: string): string {
  const slash = target.lastIndexOf('/')
  return `${target.slice(0, slash)}/_rels/${target.slice(slash + 1)}.rels`
}

/** Build the zip bytes of one planned output file (R21, deflate level 6). */
export function buildOutputZip(workbook: OpenedWorkbook, file: OutputFile): Uint8Array {
  const parts: Record<string, Uint8Array> = {}
  const sheetCount = file.sheets.length
  const sharedStrings = workbook.parts['xl/sharedStrings.xml']
  const theme = workbook.parts['xl/theme/theme1.xml']
  const hasSharedStrings = sharedStrings !== undefined
  const hasTheme = theme !== undefined

  parts['[Content_Types].xml'] = strToU8(contentTypesXml(sheetCount, hasSharedStrings, hasTheme))
  parts['_rels/.rels'] = strToU8(
    XML_DECLARATION +
      `<Relationships xmlns="${PKG_NS}"><Relationship Id="rId1" Type="${OD_REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  )
  parts['xl/workbook.xml'] = strToU8(workbookXml(workbook, file))
  parts['xl/_rels/workbook.xml.rels'] = strToU8(workbookRelsXml(sheetCount, hasSharedStrings, hasTheme))
  parts['xl/styles.xml'] = stylesBytes(workbook.parts)
  if (sharedStrings !== undefined) parts['xl/sharedStrings.xml'] = sharedStrings
  if (theme !== undefined) parts['xl/theme/theme1.xml'] = theme

  file.sheets.forEach((sheet, index) => {
    const ref = workbook.sheets.find((candidate) => candidate.name === sheet.source)
    if (ref === undefined) {
      throw new ExcelError('NOT_A_WORKBOOK', `source sheet part missing for ${sheet.source}`)
    }
    const sourceXml = sheetText(workbook.parts, ref.target)
    const rewritten =
      sheet.kind === 'whole'
        ? rewriteWholeSheet(sourceXml)
        : rewriteRowsSheet(sourceXml, sheet.headerRows, sheet.dataRows)
    const k = index + 1
    parts[`xl/worksheets/sheet${k}.xml`] = strToU8(rewritten.xml)
    if (rewritten.hyperlinkRelIds.length > 0) {
      const rels = sheetRelsBytes(workbook.parts, sheetRelsPath(ref.target), rewritten.hyperlinkRelIds)
      if (rels !== null) parts[`xl/worksheets/_rels/sheet${k}.xml.rels`] = rels
    }
  })

  return zipSync(parts, { level: 6 })
}

/** UTF-8 text of a worksheet part; a missing part is NOT_A_WORKBOOK. */
function sheetText(parts: ZipParts, target: string): string {
  const xml = partText(parts, target)
  if (xml === undefined) {
    throw new ExcelError('NOT_A_WORKBOOK', `missing worksheet part: ${target}`)
  }
  return xml
}

function contentTypesXml(sheetCount: number, hasSharedStrings: boolean, hasTheme: boolean): string {
  const overrides = [`<Override PartName="/xl/workbook.xml" ContentType="${CT.sheet}"/>`]
  for (let k = 1; k <= sheetCount; k += 1) {
    overrides.push(`<Override PartName="/xl/worksheets/sheet${k}.xml" ContentType="${CT.worksheet}"/>`)
  }
  overrides.push(`<Override PartName="/xl/styles.xml" ContentType="${CT.styles}"/>`)
  if (hasSharedStrings) {
    overrides.push(`<Override PartName="/xl/sharedStrings.xml" ContentType="${CT.sharedStrings}"/>`)
  }
  if (hasTheme) overrides.push(`<Override PartName="/xl/theme/theme1.xml" ContentType="${CT.theme}"/>`)
  return (
    XML_DECLARATION +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    `${overrides.join('')}</Types>`
  )
}

function workbookRelsXml(sheetCount: number, hasSharedStrings: boolean, hasTheme: boolean): string {
  const rels: string[] = []
  let nextId = 1
  for (let k = 1; k <= sheetCount; k += 1) {
    rels.push(
      `<Relationship Id="rId${nextId}" Type="${OD_REL}/worksheet" Target="worksheets/sheet${k}.xml"/>`,
    )
    nextId += 1
  }
  rels.push(`<Relationship Id="rId${nextId}" Type="${OD_REL}/styles" Target="styles.xml"/>`)
  nextId += 1
  if (hasSharedStrings) {
    rels.push(`<Relationship Id="rId${nextId}" Type="${OD_REL}/sharedStrings" Target="sharedStrings.xml"/>`)
    nextId += 1
  }
  if (hasTheme) {
    rels.push(`<Relationship Id="rId${nextId}" Type="${OD_REL}/theme" Target="theme/theme1.xml"/>`)
  }
  return XML_DECLARATION + `<Relationships xmlns="${PKG_NS}">${rels.join('')}</Relationships>`
}

function workbookXml(workbook: OpenedWorkbook, file: OutputFile): string {
  const sheets = file.sheets
    .map(
      (sheet, index) =>
        `<sheet name="${escapeXml(sheet.source)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
    )
    .join('')
  const workbookPr = workbook.date1904 ? '<workbookPr date1904="1"/>' : ''
  return (
    XML_DECLARATION +
    `<workbook xmlns="${MAIN_NS}" xmlns:r="${OD_REL}">` +
    workbookPr +
    `<sheets>${sheets}</sheets>` +
    '<calcPr calcId="191029"/>' +
    '</workbook>'
  )
}

/** Source styles byte for byte; a source without styles gets an empty sheet. */
function stylesBytes(parts: ZipParts): Uint8Array {
  const bytes = parts['xl/styles.xml']
  if (bytes !== undefined) return bytes
  return strToU8(
    XML_DECLARATION +
      `<styleSheet xmlns="${MAIN_NS}"><fonts count="0"/><fills count="0"/><borders count="0"/>` +
      '<cellStyleXfs count="0"/><cellXfs count="0"/></styleSheet>',
  )
}

/** The relationships the kept hyperlinks reference, copied verbatim. */
function sheetRelsBytes(parts: ZipParts, relsPath: string, ids: string[]): Uint8Array | null {
  const xml = partText(parts, relsPath)
  if (xml === undefined) return null
  const wanted = new Set(ids)
  const kept: string[] = []
  for (const element of scanElements(xml, 'Relationship', 0, xml.length)) {
    const id = element.attrs.Id
    if (id !== undefined && wanted.has(id)) kept.push(element.text)
  }
  if (kept.length === 0) return null
  return strToU8(XML_DECLARATION + `<Relationships xmlns="${PKG_NS}">${kept.join('')}</Relationships>`)
}
