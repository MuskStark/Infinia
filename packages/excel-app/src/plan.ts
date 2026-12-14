import type { Plan, Rule, SheetInfo } from './types.js'
import type { SheetChoice, WizardState } from './state.js'

/** 复杂拆分 validation, plan mapping and preview summary (specs/excel R31–R33, E24, E28). */

const HEADER_ROW_PATTERN = /^[1-9]\d*$/

/** The filesystem root itself ('/', 'C:\\', 'C:/'), now that the value may be absolute (card R9.9). */
const ROOT_ONLY_PATTERN = /^(?:[A-Za-z]:)?[\\/]$/

/** Shared prefix check: at most 80 characters, no path separator. */
function prefixError(prefix: string): string | null {
  if (prefix.length > 80 || prefix.includes('/') || prefix.includes('\\')) return 'INVALID_FILE_PREFIX'
  return null
}

/** 复杂拆分校验 (spec R32): the first error code, or null. */
export function splitValidationError(state: WizardState): string | null {
  const checked = checkedSheets(state)
  const hasSplit = checked.some(({ choice }) => choice.kind === 'whole' || choice.kind === 'column')
  if (!hasSplit) return 'NO_SPLIT_RULES'
  for (const { choice } of checked) {
    if (choice.kind !== 'column') continue
    if (choice.column === null) return 'NO_COLUMN_SELECTED'
    if (!HEADER_ROW_PATTERN.test(choice.headerRow.trim())) return 'INVALID_HEADER_ROW'
  }
  return prefixError(state.filePrefix)
}

/** 客户端校验 on 「开始拆分」: output directory, then file name prefix. The project root
 * itself ('.' or './') is not a valid output directory (spec R33, E25's last bullet), and
 * neither is a filesystem root — paths may now be absolute (specs/excel R36, card R9.9). */
export function outputValidationError(state: WizardState): string | null {
  const trimmed = state.outputDir.trim()
  if (trimmed === '' || trimmed === '.' || trimmed === './') return 'INVALID_OUTPUT_DIR'
  if (ROOT_ONLY_PATTERN.test(trimmed)) return 'INVALID_OUTPUT_DIR'
  return prefixError(state.filePrefix)
}

/** Checked sheets in workbook order. */
export function checkedSheets(state: WizardState): Array<{ sheet: SheetInfo; choice: SheetChoice }> {
  const result: Array<{ sheet: SheetInfo; choice: SheetChoice }> = []
  for (const sheet of state.sheets) {
    const choice = state.choices[sheet.name]
    if (choice !== undefined && choice.checked) result.push({ sheet, choice })
  }
  return result
}

/** The spec's Plan; null when no checked sheet is whole or by-column. Always `by.mode` 'rules'. */
export function buildPlan(state: WizardState): Plan | null {
  const rules: Rule[] = []
  let splits = false
  for (const { sheet, choice } of checkedSheets(state)) {
    if (choice.kind === 'whole') {
      rules.push({ sheet: sheet.name, whole: true })
      splits = true
    } else if (choice.kind === 'column') {
      const column = choice.column
      if (column === null) continue
      const rule: Rule = { sheet: sheet.name, column }
      const headerRow = choice.headerRow.trim()
      if (headerRow !== '1') rule.headerRow = Number(headerRow)
      rules.push(rule)
      splits = true
    } else {
      rules.push({ sheet: sheet.name, copyAll: true })
    }
  }
  if (!splits) return null
  const plan: Plan = { source: state.sourcePath, by: { mode: 'rules', rules } }
  if (state.filePrefix !== '') plan.filePrefix = state.filePrefix
  return plan
}

/** Checked sheet names per kind, workbook order — the preview's tags and sentence. */
export function summaryParts(state: WizardState): { column: string[]; whole: string[]; copyAll: string[] } {
  const parts = { column: [] as string[], whole: [] as string[], copyAll: [] as string[] }
  for (const { sheet, choice } of checkedSheets(state)) {
    if (choice.kind === 'whole') parts.whole.push(sheet.name)
    else if (choice.kind === 'column') parts.column.push(sheet.name)
    else parts.copyAll.push(sheet.name)
  }
  return parts
}
