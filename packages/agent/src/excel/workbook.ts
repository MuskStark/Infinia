/**
 * Workbook opening (specs/excel/SPEC.md R1/R2, card R6.2a): stat → size cap →
 * extension → byte read → zip; then parse `xl/workbook.xml` (sheet list in
 * document order, `date1904`), its relationships, the shared strings and the
 * number formats. Bytes only ever arrive through the injected `FsPort`.
 */

import type { FsPort } from '@infinia/v2-protocol'

import { ExcelError, mapPortError } from './error.js'
import { partText, unzipWorkbook, type ZipParts } from './zip.js'
import { findElement, parseAttrs, scanElements, textOfTags } from './xml.js'

/** One `<sheet name r:id>` of `xl/workbook.xml`, in document order. */
export interface WorkbookSheetRef {
  name: string
  /** Normalised zip path of the worksheet part (card zip basics). */
  target: string
}

/** Everything the read side needs from an opened `.xlsx` package. */
export interface OpenedWorkbook {
  /** Normalised workspace-relative source path (R1). */
  source: string
  parts: ZipParts
  sheets: WorkbookSheetRef[]
  sharedStrings: string[]
  /** numFmtId of each `<xf>` of `<cellXfs>`, by style index (R11). */
  styleNumFmtIds: number[]
  /** Custom `<numFmt numFmtId formatCode>` codes (R11). */
  numFmtCodes: Map<number, string>
  date1904: boolean
}

/** R2: the 200 MiB source cap, decided from `stat().size` before reading. */
const MAX_WORKBOOK_BYTES = 200 * 1024 * 1024

/** R2: `.xlsx` extension only, case-insensitive, checked before existence. */
export function assertXlsxExtension(path: string): void {
  if (!path.toLowerCase().endsWith('.xlsx')) {
    throw new ExcelError('UNSUPPORTED_FILE', `only .xlsx workbooks are supported: ${path}`)
  }
}

/** Resolve a relationship target to a zip part path (card zip basics). */
export function resolveRelationTarget(target: string): string {
  const segments = (target.startsWith('/') ? target.slice(1) : `xl/${target}`).split('/')
  const out: string[] = []
  for (const segment of segments) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') out.pop()
    else out.push(segment)
  }
  return out.join('/')
}

/**
 * Open the workbook at `path` under `root` (R1/R2): normalise (out-of-root →
 * `PATH_OUTSIDE_ROOT`), extension, existence, size cap, then zip parse.
 */
export async function openWorkbook(fs: FsPort, root: string, path: string): Promise<OpenedWorkbook> {
  let normalized: string
  try {
    normalized = await fs.normalize(root, path)
  } catch (error) {
    mapPortError(error)
  }
  assertXlsxExtension(normalized)
  let size: number | undefined
  try {
    const stat = await fs.stat(root, normalized)
    if (stat !== null) size = stat.size
  } catch (error) {
    mapPortError(error)
  }
  if (size === undefined) throw new ExcelError('NOT_FOUND', `workbook not found: ${path}`)
  if (size > MAX_WORKBOOK_BYTES) {
    throw new ExcelError('FILE_TOO_LARGE', `workbook exceeds the 200 MiB limit: ${path}`)
  }
  let bytes: Uint8Array
  try {
    bytes = (await fs.readBytes(root, normalized)).bytes
  } catch (error) {
    mapPortError(error)
  }
  return parseWorkbookParts(normalized, unzipWorkbook(bytes))
}

/** Parse the already-unzipped package into an {@link OpenedWorkbook}. */
export function parseWorkbookParts(source: string, parts: ZipParts): OpenedWorkbook {
  const workbookXml = partText(parts, 'xl/workbook.xml')
  if (workbookXml === undefined) {
    throw new ExcelError('NOT_A_WORKBOOK', 'file has no xl/workbook.xml part')
  }
  return {
    source,
    parts,
    sheets: parseSheetRefs(workbookXml, parseRels(parts)),
    sharedStrings: parseSharedStrings(parts),
    styleNumFmtIds: parseStyleNumFmtIds(parts),
    numFmtCodes: parseNumFmtCodes(parts),
    date1904: parseDate1904(workbookXml),
  }
}

/** `<workbookPr date1904="1"/>` (or `"true"`) switches the date system. */
function parseDate1904(workbookXml: string): boolean {
  const element = findElement(workbookXml, 'workbookPr')
  const value = element?.attrs.date1904
  return value === '1' || value === 'true'
}

/** Relationship id → normalised zip target, from the workbook's rels part. */
function parseRels(parts: ZipParts): Map<string, string> {
  const xml = partText(parts, 'xl/_rels/workbook.xml.rels')
  const rels = new Map<string, string>()
  if (xml !== undefined) {
    for (const element of scanElements(xml, 'Relationship', 0, xml.length)) {
      const id = element.attrs.Id
      const target = element.attrs.Target
      if (id !== undefined && target !== undefined) rels.set(id, resolveRelationTarget(target))
    }
  }
  return rels
}

/** `<sheets>` in document order: `<sheet name r:id>` → part path. */
function parseSheetRefs(workbookXml: string, rels: Map<string, string>): WorkbookSheetRef[] {
  const refs: WorkbookSheetRef[] = []
  for (const element of scanElements(workbookXml, 'sheet', 0, workbookXml.length)) {
    const name = element.attrs.name
    const rid = element.attrs['r:id'] ?? element.attrs.id
    const target = rid === undefined ? undefined : rels.get(rid)
    if (name === undefined || target === undefined) {
      throw new ExcelError('NOT_A_WORKBOOK', 'workbook sheet has no usable relationship')
    }
    refs.push({ name, target })
  }
  return refs
}

/** Shared strings: every `<si>`, skipping `<rPh>` runs (R10). */
function parseSharedStrings(parts: ZipParts): string[] {
  const xml = partText(parts, 'xl/sharedStrings.xml')
  if (xml === undefined) return []
  const strings: string[] = []
  for (const element of scanElements(xml, 'si', 0, xml.length)) {
    const withoutPhonetic = element.text.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '')
    strings.push(textOfTags(withoutPhonetic, 0, withoutPhonetic.length))
  }
  return strings
}

/** `<numFmt numFmtId formatCode>` custom codes (R11). */
function parseNumFmtCodes(parts: ZipParts): Map<number, string> {
  const codes = new Map<number, string>()
  const xml = partText(parts, 'xl/styles.xml')
  if (xml === undefined) return codes
  for (const element of scanElements(xml, 'numFmt', 0, xml.length)) {
    const id = element.attrs.numFmtId
    const code = element.attrs.formatCode
    if (id !== undefined && code !== undefined) codes.set(Number(id), code)
  }
  return codes
}

/** numFmtId of every `<xf>` inside `<cellXfs>`, by style index (R11). */
function parseStyleNumFmtIds(parts: ZipParts): number[] {
  const xml = partText(parts, 'xl/styles.xml')
  if (xml === undefined) return []
  const cellXfs = findElement(xml, 'cellXfs')
  if (cellXfs === undefined) return []
  return scanElements(cellXfs.inner, 'xf', 0, cellXfs.inner.length).map((element) => {
    const id = element.attrs.numFmtId
    return id === undefined ? 0 : Number(id)
  })
}
