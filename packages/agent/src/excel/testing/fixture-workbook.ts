/**
 * Minimal in-test `.xlsx` writer (card R6.2a tests; card R6.2b reuses it):
 * `fflate.zipSync` plus hand-built parts — `[Content_Types].xml`,
 * `_rels/.rels`, `xl/workbook.xml`, `xl/_rels/workbook.xml.rels`,
 * `xl/styles.xml`, `xl/sharedStrings.xml` and `xl/worksheets/sheetN.xml`.
 * Test-only: never imported by `index.ts`.
 */

import { strToU8, zipSync } from 'fflate'

/** One fixture cell: value plus optional stored-shape overrides. */
export interface FixtureCell {
  value: string | number | boolean
  type?: 's' | 'inlineStr' | 'n' | 'b' | 'str' | 'e'
  style?: number
  /** Formula body without the leading `=`; the cached value stays in `value`. */
  formula?: string
  /** Extra attribute text inside the `<f>` tag (e.g. shared-formula markers). */
  formulaAttrs?: string
  /** Emit no cached `<v>` (E8's formula cell without a cached value). */
  omitValue?: boolean
  /**
   * Verbatim `<v>` inner text on a t-less numeric cell; `''` emits the
   * generator-style empty `<v />` (empty-value follow-up tests).
   */
  rawValue?: string
  /** Explicit cell reference; defaults to the grid position (`A1` style). */
  ref?: string
}

export interface FixtureSheet {
  name: string
  /** Index i is row i+1; `null` skips the row (no `<row>` element at all). */
  rows: (FixtureCell[] | null)[]
  /** Rows declared with explicit numbers beyond `rows` (sparse sheets, E14). */
  sparseRows?: { number: number; cells: FixtureCell[] }[]
  merges?: string[]
  conditionalFormatting?: { range: string }[]
  dataValidations?: { range: string; formula1?: string }[]
  hyperlinks?: { ref: string; target: string }[]
  /** Number of frozen top rows (freeze pane). */
  freezeRows?: number
  /** `<dimension ref>` of the sheet (write-side tests). */
  dimension?: string
  /** `<autoFilter ref>` of the sheet (write-side tests). */
  autoFilter?: string
}

export interface FixtureWorkbook {
  sheets: FixtureSheet[]
  /** Emit `<workbookPr date1904="1"/>` (R11). */
  date1904?: boolean
  /** Custom number formats (R11). */
  numFmts?: { id: number; code: string }[]
  /** Style index → numFmtId; defaults to one general style. */
  cellXfs?: number[]
  /** Raw `<si>` inner XML appended after the generated shared strings. */
  extraSharedStrings?: string[]
  /** Emit an `xl/theme/theme1.xml` part (write-side tests). */
  theme?: boolean
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** 0-based column index → spreadsheet letters (`A`, `B`, … `AA`). */
function columnLetter(index: number): string {
  let rest = index + 1
  let out = ''
  while (rest > 0) {
    const remainder = (rest - 1) % 26
    out = String.fromCharCode(65 + remainder) + out
    rest = Math.floor((rest - 1) / 26)
  }
  return out
}

function defaultType(value: FixtureCell['value']): 's' | 'n' | 'b' {
  if (typeof value === 'string') return 's'
  if (typeof value === 'boolean') return 'b'
  return 'n'
}

function formulaXml(cell: FixtureCell): string {
  const attrs = cell.formulaAttrs ?? ''
  if (cell.formula === '') return `<f${attrs}/>`
  return `<f${attrs}>${escapeXml(cell.formula ?? '')}</f>`
}

function cellXml(cell: FixtureCell, rowNumber: number, columnIndex: number, shared: string[]): string {
  const ref = cell.ref ?? `${columnLetter(columnIndex)}${rowNumber}`
  const style = cell.style === undefined ? '' : ` s="${cell.style}"`
  const type = cell.type ?? defaultType(cell.value)
  const omit = cell.omitValue === true
  const body: string[] = []
  if (cell.formula !== undefined) body.push(formulaXml(cell))
  if (cell.rawValue !== undefined) {
    body.push(cell.rawValue === '' ? '<v />' : `<v>${cell.rawValue}</v>`)
    return `<c r="${ref}"${style}>${body.join('')}</c>`
  }
  if (type === 's') {
    let index: number
    if (typeof cell.value === 'number') {
      index = cell.value
    } else {
      shared.push(String(cell.value))
      index = shared.length - 1
    }
    if (!omit) body.push(`<v>${index}</v>`)
    return `<c r="${ref}" t="s"${style}>${body.join('')}</c>`
  }
  if (type === 'inlineStr') {
    body.push(`<is><t xml:space="preserve">${escapeXml(String(cell.value))}</t></is>`)
    return `<c r="${ref}" t="inlineStr"${style}>${body.join('')}</c>`
  }
  if (type === 'b') {
    const truthy = cell.value !== false && cell.value !== 0 && cell.value !== '0'
    if (!omit) body.push(`<v>${truthy ? '1' : '0'}</v>`)
    return `<c r="${ref}" t="b"${style}>${body.join('')}</c>`
  }
  if (type === 'str' || type === 'e') {
    if (!omit) body.push(`<v>${escapeXml(String(cell.value))}</v>`)
    return `<c r="${ref}" t="${type}"${style}>${body.join('')}</c>`
  }
  if (!omit) body.push(`<v>${String(cell.value)}</v>`)
  return `<c r="${ref}"${style}>${body.join('')}</c>`
}

function rowXml(cells: FixtureCell[], rowNumber: number, shared: string[]): string {
  if (cells.length === 0) return `<row r="${rowNumber}"/>`
  const inner = cells.map((cell, index) => cellXml(cell, rowNumber, index, shared)).join('')
  return `<row r="${rowNumber}">${inner}</row>`
}

function sheetXml(sheet: FixtureSheet, shared: string[]): string {
  const parts: string[] = []
  if (sheet.freezeRows !== undefined && sheet.freezeRows > 0) {
    parts.push(
      `<pane ySplit="${sheet.freezeRows}" topLeftCell="A${sheet.freezeRows + 1}" activePane="bottomLeft" state="frozen"/>`,
    )
  }
  if (sheet.dimension !== undefined) parts.push(`<dimension ref="${sheet.dimension}"/>`)
  parts.push('<sheetData>')
  const declared: { number: number; cells: FixtureCell[] }[] = []
  sheet.rows.forEach((cells, index) => {
    if (cells !== null) declared.push({ number: index + 1, cells })
  })
  declared.push(...(sheet.sparseRows ?? []))
  declared.sort((a, b) => a.number - b.number)
  for (const row of declared) parts.push(rowXml(row.cells, row.number, shared))
  parts.push('</sheetData>')
  if (sheet.autoFilter !== undefined) parts.push(`<autoFilter ref="${sheet.autoFilter}"/>`)
  if (sheet.merges !== undefined && sheet.merges.length > 0) {
    const cells = sheet.merges.map((ref) => `<mergeCell ref="${ref}"/>`).join('')
    parts.push(`<mergeCells count="${sheet.merges.length}">${cells}</mergeCells>`)
  }
  let priority = 1
  for (const rule of sheet.conditionalFormatting ?? []) {
    parts.push(
      `<conditionalFormatting sqref="${rule.range}"><cfRule type="cellIs" dxfId="0" priority="${priority}" operator="greaterThan"><formula>0</formula></cfRule></conditionalFormatting>`,
    )
    priority += 1
  }
  if (sheet.dataValidations !== undefined && sheet.dataValidations.length > 0) {
    const items = sheet.dataValidations
      .map((rule) => {
        const formula = rule.formula1 === undefined ? '' : ` formula1="${escapeXml(rule.formula1)}"`
        return `<dataValidation type="list" allowBlank="1" sqref="${rule.range}"${formula}/>`
      })
      .join('')
    parts.push(`<dataValidations count="${sheet.dataValidations.length}">${items}</dataValidations>`)
  }
  if (sheet.hyperlinks !== undefined && sheet.hyperlinks.length > 0) {
    const links = sheet.hyperlinks
      .map((link, index) => `<hyperlink ref="${link.ref}" r:id="rIdHl${index + 1}"/>`)
      .join('')
    parts.push(`<hyperlinks>${links}</hyperlinks>`)
  }
  const xml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `${parts.join('')}</worksheet>`
  return xml
}

/** Build a whole workbook package as zip bytes. */
export function buildWorkbookBytes(fixture: FixtureWorkbook): Uint8Array {
  const shared: string[] = []
  const parts: Record<string, Uint8Array> = {}
  fixture.sheets.forEach((sheet, index) => {
    parts[`xl/worksheets/sheet${index + 1}.xml`] = strToU8(sheetXml(sheet, shared))
    if (sheet.hyperlinks !== undefined && sheet.hyperlinks.length > 0) {
      const links = sheet.hyperlinks
        .map(
          (link, linkIndex) =>
            `<Relationship Id="rIdHl${linkIndex + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(link.target)}" TargetMode="External"/>`,
        )
        .join('')
      parts[`xl/worksheets/_rels/sheet${index + 1}.xml.rels`] =
        strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${links}</Relationships>`)
    }
  })
  const workbookBody = fixture.date1904 === true ? '<workbookPr date1904="1"/>' : ''
  const sheetTags = fixture.sheets
    .map((sheet, index) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`)
    .join('')
  parts['xl/workbook.xml'] = strToU8(
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${workbookBody}<sheets>${sheetTags}</sheets></workbook>`,
  )
  const relTargets = [
    ...fixture.sheets.map((sheet, index) => sheetTagTarget(index + 1)),
    '<Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
    '<Relationship Id="rIdSS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>',
  ]
  if (fixture.theme === true) {
    parts['xl/theme/theme1.xml'] = strToU8(
      '<theme xmlns="http://schemas.openxmlformats.org/drawingml/2006/main"><themeElements/></theme>',
    )
    relTargets.push(
      '<Relationship Id="rIdT" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>',
    )
  }
  parts['xl/_rels/workbook.xml.rels'] = strToU8(
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relTargets.join('')}</Relationships>`,
  )
  parts['xl/styles.xml'] = strToU8(stylesXml(fixture))
  const generated = shared
    .map((text) => `<si><t xml:space="preserve">${escapeXml(text)}</t></si>`)
    .join('')
  const extra = (fixture.extraSharedStrings ?? []).join('')
  const total = shared.length + (fixture.extraSharedStrings ?? []).length
  parts['xl/sharedStrings.xml'] = strToU8(
    `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${total}" uniqueCount="${total}">${generated}${extra}</sst>`,
  )
  parts['_rels/.rels'] = strToU8(
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  )
  parts['[Content_Types].xml'] = strToU8(contentTypesXml(fixture))
  return zipSync(parts)
}

function sheetTagTarget(index: number): string {
  return `<Relationship Id="rId${index}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index}.xml"/>`
}

function stylesXml(fixture: FixtureWorkbook): string {
  const numFmts =
    fixture.numFmts === undefined || fixture.numFmts.length === 0
      ? ''
      : `<numFmts count="${fixture.numFmts.length}">${fixture.numFmts
          .map((format) => `<numFmt numFmtId="${format.id}" formatCode="${escapeXml(format.code)}"/>`)
          .join('')}</numFmts>`
  const xfs = fixture.cellXfs ?? [0]
  const items = xfs
    .map((numFmtId) => `<xf numFmtId="${numFmtId}" fontId="0" fillId="0" borderId="0" xfId="0"/>`)
    .join('')
  return (
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `${numFmts}<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>` +
    '<fills count="1"><fill><patternFill patternType="none"/></fill></fills>' +
    '<borders count="1"><border/></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs count="${xfs.length}">${items}</cellXfs>` +
    '</styleSheet>'
  )
}

function contentTypesXml(fixture: FixtureWorkbook): string {
  const overrides = [
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>',
    ...(fixture.theme === true
      ? ['<Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>']
      : []),
    ...fixture.sheets.map(
      (sheet, index) =>
        `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    ),
  ].join('')
  return (
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    `${overrides}</Types>`
  )
}
