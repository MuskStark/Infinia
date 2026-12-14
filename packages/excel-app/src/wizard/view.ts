import type { Dispatch } from 'react'
import type { BridgeClient } from '../bridge/client.js'
import type { Dictionary } from '../i18n.js'
import { format } from '../i18n.js'
import type { ColumnInfo } from '../types.js'
import type { SheetChoice, WizardAction, WizardState } from '../state.js'
import type { BrowseApi } from './useBrowse.js'

export interface StepProps {
  state: WizardState
  dispatch: Dispatch<WizardAction>
  bridge: BridgeClient
  dict: Dictionary
  browse: BrowseApi
}

export function stepIndex(step: WizardState['step']): number {
  switch (step) {
    case 'source':
    case 'reading':
      return 0
    case 'split':
      return 1
    case 'preview':
      return 2
    default:
      return 3
  }
}

export const STEP_KEYS = ['stepSource', 'stepSplit', 'stepPreview', 'stepRun'] as const

/** Header text of a column, or 「第 N 列」 when the header is empty (specs/excel R7, R31). */
export function columnLabel(dict: Dictionary, column: ColumnInfo): string {
  return column.header === '' ? format(dict['columnFallback'], { n: column.index + 1 }) : column.header
}

/** Visible text of the 拆分依据 trigger for a sheet's choice (specs/excel R31). */
export function splitByLabel(dict: Dictionary, choice: SheetChoice, columns: ColumnInfo[]): string {
  if (choice.kind === 'whole') return dict['whole']
  if (choice.kind === 'copyAll') return dict['copyAll']
  const column = columns.find(candidate => candidate.index === choice.column)
  return format(dict['columnDisplay'], { column: columnLabel(dict, column ?? { index: choice.column ?? 0, header: '' }) })
}

/** The …One key when the number is 1, the {n} template otherwise. */
export function sheetCountText(dict: Dictionary, count: number): string {
  return count === 1 ? dict['sheetCountOne'] : format(dict['sheetCount'], { n: count })
}

export function fileCountText(dict: Dictionary, count: number): string {
  return count === 1 ? dict['fileCountOne'] : format(dict['fileCount'], { n: count })
}

/** 「已写出 N 个文件到 」— the directory itself is rendered as <code> next to it. */
export function doneSummaryText(dict: Dictionary, count: number): string {
  return count === 1 ? format(dict['doneSummaryOne'], { dir: '' }) : format(dict['doneSummary'], { n: count, dir: '' })
}

export function workbooksCountText(dict: Dictionary, count: number): string {
  return count === 1 ? dict['workbooksCountOne'] : format(dict['workbooksCount'], { n: count })
}

export function tellAssistantText(state: WizardState, dict: Dictionary): string {
  const split = state.split
  if (split === null) return ''
  return format(dict['tellAssistantTemplate'], {
    source: state.sourcePath,
    count: split.fileCount,
    dir: split.outputDir,
  })
}

export function formatSize(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}
