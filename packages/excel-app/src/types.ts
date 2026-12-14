/** Shared shapes of the Excel splitter wizard (specs/excel/SPEC.md). */

export type Locale = 'zh' | 'en'
export type Theme = 'light' | 'dark'

export interface ColumnInfo {
  index: number
  header: string
}

export interface SheetInfo {
  name: string
  columns: ColumnInfo[]
}

/** One `.xlsx` file listed by `browse {kind:"workbook"}`; path is workspace-relative, `/`-separated. */
export interface WorkbookEntry {
  path: string
  size?: number
}

export interface EstimateFile {
  name: string
  sheetCount: number
  rows: number
}

export interface EstimateInfo {
  fileCount: number
  files: EstimateFile[]
  truncated: boolean
}

export interface SplitOutcome {
  outputDir: string
  fileCount: number
  files: string[]
}

export interface Rule {
  sheet: string
  headerRow?: number
  column?: number | string
  copyAll?: boolean
  /** 〔R8 revision〕 the sheet is written whole into one file named after the sheet. */
  whole?: boolean
}

export interface Plan {
  source: string
  filePrefix?: string
  by:
    | { mode: 'sheet'; sheets?: string[] }
    | { mode: 'column'; sheet: string; column: number | string }
    | { mode: 'rules'; rules: Rule[] }
}
