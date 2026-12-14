import type { ColumnInfo, EstimateInfo, SheetInfo, SplitOutcome, WorkbookEntry } from './types.js'

/** Defensive readers for the tools' `structuredContent` shapes (specs/excel/SPEC.md 接口). */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseSheets(data: unknown): SheetInfo[] | null {
  if (!isRecord(data) || !Array.isArray(data['sheets'])) return null
  const sheets: SheetInfo[] = []
  for (const item of data['sheets']) {
    if (!isRecord(item) || typeof item['name'] !== 'string' || !Array.isArray(item['columns'])) return null
    const columns: ColumnInfo[] = []
    for (const column of item['columns']) {
      if (!isRecord(column) || typeof column['index'] !== 'number' || typeof column['header'] !== 'string') return null
      columns.push({ index: column['index'], header: column['header'] })
    }
    sheets.push({ name: item['name'], columns })
  }
  return sheets
}

export function parseEstimate(data: unknown): EstimateInfo | null {
  if (!isRecord(data) || typeof data['fileCount'] !== 'number' || typeof data['truncated'] !== 'boolean') return null
  if (!Array.isArray(data['files'])) return null
  const files = []
  for (const item of data['files']) {
    if (
      !isRecord(item) ||
      typeof item['name'] !== 'string' ||
      typeof item['sheetCount'] !== 'number' ||
      typeof item['rows'] !== 'number'
    ) {
      return null
    }
    files.push({ name: item['name'], sheetCount: item['sheetCount'], rows: item['rows'] })
  }
  return { fileCount: data['fileCount'], files, truncated: data['truncated'] }
}

export function parseSplit(data: unknown): SplitOutcome | null {
  if (
    !isRecord(data) ||
    typeof data['outputDir'] !== 'string' ||
    typeof data['fileCount'] !== 'number' ||
    !Array.isArray(data['files'])
  ) {
    return null
  }
  const files = []
  for (const item of data['files']) {
    if (typeof item !== 'string') return null
    files.push(item)
  }
  return { outputDir: data['outputDir'], fileCount: data['fileCount'], files }
}

export function parseEntries(data: unknown): WorkbookEntry[] | null {
  if (!isRecord(data) || !Array.isArray(data['entries'])) return null
  const entries: WorkbookEntry[] = []
  for (const item of data['entries']) {
    if (!isRecord(item) || typeof item['path'] !== 'string') return null
    const size = item['size']
    if (size !== undefined && typeof size !== 'number') return null
    if (typeof size === 'number') entries.push({ path: item['path'], size })
    else entries.push({ path: item['path'] })
  }
  return entries
}

/** Reads the `browse {kind:"directory"}` result: keeps the entries with `kind === 'directory'`
 * and returns the last path segment of each path; null when the shape itself is wrong. */
export function parseDirectoryNames(data: unknown): string[] | null {
  if (!isRecord(data) || !Array.isArray(data['entries'])) return null
  const names: string[] = []
  for (const item of data['entries']) {
    if (!isRecord(item)) return null
    if (item['kind'] !== 'directory') continue
    const path = item['path']
    if (typeof path !== 'string') return null
    const cut = path.lastIndexOf('/')
    names.push(cut === -1 ? path : path.slice(cut + 1))
  }
  return names
}
