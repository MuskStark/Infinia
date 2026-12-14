import { describe, expect, it } from 'vitest'
import { buildPlan, checkedSheets, outputValidationError, splitValidationError, summaryParts } from './plan.js'
import { initialWizardState, reducer, type WizardAction, type WizardState } from './state.js'
import type { SheetInfo } from './types.js'

const SHEETS: SheetInfo[] = [
  {
    name: 'Orders',
    columns: [
      { index: 0, header: 'Region' },
      { index: 1, header: 'Amount' },
      { index: 2, header: 'Date' },
    ],
  },
  { name: 'Notes', columns: [{ index: 0, header: 'Note' }] },
  { name: 'Dict', columns: [{ index: 0, header: 'Key' }] },
  { name: 'Extra', columns: [{ index: 0, header: 'X' }] },
]

function run(state: WizardState, ...actions: WizardAction[]): WizardState {
  return actions.reduce(reducer, state)
}

function analyzed(...actions: WizardAction[]): WizardState {
  return run(initialWizardState, { type: 'analyze_ok', path: 'orders.xlsx', sheets: SHEETS }, ...actions)
}

describe('buildPlan (spec E28)', () => {
  it('maps the E28 configuration to rules-mode rules in workbook order', () => {
    const state = analyzed(
      { type: 'set_kind', sheet: 'Orders', kind: 'column', column: 0 },
      { type: 'set_kind', sheet: 'Notes', kind: 'whole' },
      { type: 'set_kind', sheet: 'Dict', kind: 'copyAll' },
      { type: 'set_checked', sheet: 'Extra', checked: false },
      { type: 'set_file_prefix', value: 'q1' },
    )
    expect(buildPlan(state)).toEqual({
      source: 'orders.xlsx',
      filePrefix: 'q1',
      by: {
        mode: 'rules',
        rules: [{ sheet: 'Orders', column: 0 }, { sheet: 'Notes', whole: true }, { sheet: 'Dict', copyAll: true }],
      },
    })
  })

  it('adds headerRow when the header row is not 1', () => {
    const state = analyzed(
      { type: 'check_all', checked: false },
      { type: 'set_checked', sheet: 'Orders', checked: true },
      { type: 'set_kind', sheet: 'Orders', kind: 'column', column: 0 },
      { type: 'set_header_row', sheet: 'Orders', value: '3' },
    )
    expect(buildPlan(state)).toEqual({
      source: 'orders.xlsx',
      by: { mode: 'rules', rules: [{ sheet: 'Orders', column: 0, headerRow: 3 }] },
    })
  })

  it('omits filePrefix when it is empty', () => {
    const state = analyzed(
      { type: 'check_all', checked: false },
      { type: 'set_checked', sheet: 'Orders', checked: true },
      { type: 'set_kind', sheet: 'Orders', kind: 'column', column: 0 },
      { type: 'set_file_prefix', value: '' },
    )
    expect(buildPlan(state)).toEqual({
      source: 'orders.xlsx',
      by: { mode: 'rules', rules: [{ sheet: 'Orders', column: 0 }] },
    })
  })

  it('returns null when nothing is checked', () => {
    expect(buildPlan(analyzed({ type: 'check_all', checked: false }))).toBeNull()
  })

  it('returns null when only copyAll sheets are checked', () => {
    const state = analyzed(
      { type: 'check_all', checked: false },
      { type: 'set_checked', sheet: 'Notes', checked: true },
      { type: 'set_kind', sheet: 'Notes', kind: 'copyAll' },
    )
    expect(buildPlan(state)).toBeNull()
  })

  it('maps the all-default configuration to whole-sheet rules', () => {
    expect(buildPlan(analyzed())).toEqual({
      source: 'orders.xlsx',
      by: {
        mode: 'rules',
        rules: [
          { sheet: 'Orders', whole: true },
          { sheet: 'Notes', whole: true },
          { sheet: 'Dict', whole: true },
          { sheet: 'Extra', whole: true },
        ],
      },
    })
  })
})

describe('splitValidationError (spec E24)', () => {
  it('nothing checked → NO_SPLIT_RULES', () => {
    expect(splitValidationError(analyzed({ type: 'check_all', checked: false }))).toBe('NO_SPLIT_RULES')
  })

  it('only copyAll checked → NO_SPLIT_RULES', () => {
    const state = analyzed(
      { type: 'check_all', checked: false },
      { type: 'set_checked', sheet: 'Notes', checked: true },
      { type: 'set_kind', sheet: 'Notes', kind: 'copyAll' },
    )
    expect(splitValidationError(state)).toBe('NO_SPLIT_RULES')
  })

  it('a column sheet without a column → NO_COLUMN_SELECTED', () => {
    const state: WizardState = {
      ...analyzed(),
      choices: {
        Orders: { checked: true, kind: 'column', column: null, headerRow: '1' },
        Notes: { checked: false, kind: 'whole', column: null, headerRow: '1' },
        Dict: { checked: false, kind: 'whole', column: null, headerRow: '1' },
        Extra: { checked: false, kind: 'whole', column: null, headerRow: '1' },
      },
    }
    expect(splitValidationError(state)).toBe('NO_COLUMN_SELECTED')
  })

  it('a column sheet with an empty or non-integer header row → INVALID_HEADER_ROW', () => {
    for (const value of ['', '0', '1.5', 'a', '-1', ' 1x']) {
      const state = analyzed(
        { type: 'set_kind', sheet: 'Orders', kind: 'column', column: 0 },
        { type: 'set_header_row', sheet: 'Orders', value },
      )
      expect(splitValidationError(state), `header row ${JSON.stringify(value)}`).toBe('INVALID_HEADER_ROW')
    }
  })

  it('a header row with surrounding spaces is trimmed before the check', () => {
    const state = analyzed(
      { type: 'set_kind', sheet: 'Orders', kind: 'column', column: 0 },
      { type: 'set_header_row', sheet: 'Orders', value: ' 2 ' },
    )
    expect(splitValidationError(state)).toBeNull()
  })

  it('prefix a/b → INVALID_FILE_PREFIX (E24)', () => {
    const state = analyzed(
      { type: 'set_kind', sheet: 'Orders', kind: 'column', column: 0 },
      { type: 'set_file_prefix', value: 'a/b' },
    )
    expect(splitValidationError(state)).toBe('INVALID_FILE_PREFIX')
  })

  it('a valid configuration → null', () => {
    expect(splitValidationError(analyzed({ type: 'set_kind', sheet: 'Orders', kind: 'column', column: 0 }))).toBeNull()
    expect(splitValidationError(analyzed())).toBeNull()
  })
})

describe('outputValidationError (client check on 「开始拆分」)', () => {
  it('a blank output directory → INVALID_OUTPUT_DIR', () => {
    const state = analyzed({ type: 'set_output_dir', value: '   ' })
    expect(outputValidationError(state)).toBe('INVALID_OUTPUT_DIR')
  })

  it('the project root itself → INVALID_OUTPUT_DIR (E25 last bullet)', () => {
    expect(outputValidationError(analyzed({ type: 'set_output_dir', value: '.' }))).toBe('INVALID_OUTPUT_DIR')
    expect(outputValidationError(analyzed({ type: 'set_output_dir', value: './' }))).toBe('INVALID_OUTPUT_DIR')
    expect(outputValidationError(analyzed({ type: 'set_output_dir', value: ' . ' }))).toBe('INVALID_OUTPUT_DIR')
    expect(outputValidationError(analyzed({ type: 'set_output_dir', value: 'data/2026/' }))).toBeNull()
  })

  it('a long or separator prefix → INVALID_FILE_PREFIX', () => {
    const long = analyzed({ type: 'set_output_dir', value: 'out/' }, { type: 'set_file_prefix', value: 'x'.repeat(81) })
    expect(outputValidationError(long)).toBe('INVALID_FILE_PREFIX')
    const slashed = analyzed({ type: 'set_output_dir', value: 'out/' }, { type: 'set_file_prefix', value: 'a/b' })
    expect(outputValidationError(slashed)).toBe('INVALID_FILE_PREFIX')
    const backslashed = analyzed({ type: 'set_output_dir', value: 'out/' }, { type: 'set_file_prefix', value: 'a\\b' })
    expect(outputValidationError(backslashed)).toBe('INVALID_FILE_PREFIX')
    const ok = analyzed({ type: 'set_output_dir', value: 'out/' }, { type: 'set_file_prefix', value: 'x'.repeat(80) })
    expect(outputValidationError(ok)).toBeNull()
  })
})

describe('checkedSheets and summaryParts (spec R33)', () => {
  it('lists the checked sheets in workbook order with their choices', () => {
    const state = analyzed(
      { type: 'set_kind', sheet: 'Orders', kind: 'column', column: 1 },
      { type: 'set_checked', sheet: 'Notes', checked: false },
    )
    expect(checkedSheets(state).map(({ sheet }) => sheet.name)).toEqual(['Orders', 'Dict', 'Extra'])
    expect(checkedSheets(state)[0]?.choice.kind).toBe('column')
  })

  it('splits the checked sheet names by kind', () => {
    const state = analyzed(
      { type: 'set_kind', sheet: 'Orders', kind: 'column', column: 0 },
      { type: 'set_kind', sheet: 'Notes', kind: 'copyAll' },
      { type: 'set_checked', sheet: 'Extra', checked: false },
    )
    expect(summaryParts(state)).toEqual({ column: ['Orders'], whole: ['Dict'], copyAll: ['Notes'] })
  })

  it('an empty split has empty parts', () => {
    expect(summaryParts(analyzed({ type: 'check_all', checked: false }))).toEqual({
      column: [],
      whole: [],
      copyAll: [],
    })
  })
})
