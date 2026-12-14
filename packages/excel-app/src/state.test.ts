import { describe, expect, it } from 'vitest'
import {
  defaultChoice,
  defaultChoices,
  defaultOutputDir,
  initialWizardState,
  reducer,
  type SheetChoice,
  type WizardAction,
  type WizardState,
} from './state.js'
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

const OTHER_SHEETS: SheetInfo[] = [{ name: 'X', columns: [{ index: 0, header: 'Y' }] }]

const ESTIMATE = { fileCount: 3, files: [], truncated: false }
const SPLIT = { outputDir: 'out/custom/', fileCount: 3, files: ['a.xlsx'] }

function run(state: WizardState, ...actions: WizardAction[]): WizardState {
  return actions.reduce(reducer, state)
}

function choiceOf(state: WizardState, sheet: string): SheetChoice {
  const choice = state.choices[sheet]
  if (choice === undefined) throw new Error(`missing choice for ${sheet}`)
  return choice
}

function analyzed(...actions: WizardAction[]): WizardState {
  return run(initialWizardState, { type: 'analyze_ok', path: 'orders.xlsx', sheets: SHEETS }, ...actions)
}

function configured(...actions: WizardAction[]): WizardState {
  return analyzed(
    { type: 'set_kind', sheet: 'Orders', kind: 'column', column: 0 },
    { type: 'set_file_prefix', value: 'q1' },
    { type: 'estimate_ok', estimate: ESTIMATE },
    ...actions,
  )
}

describe('defaults', () => {
  it('initialWizardState sits on 选择文件 with everything empty', () => {
    expect(initialWizardState).toEqual({
      step: 'source',
      sourcePath: '',
      sourceSize: null,
      analyzedSource: null,
      sheets: [],
      choices: {},
      filePrefix: '',
      outputDir: '',
      estimate: null,
      split: null,
      error: null,
    })
  })

  it('defaultChoices checks every sheet as 整表输出 with header row 1', () => {
    expect(defaultChoice()).toEqual({ checked: true, kind: 'whole', column: null, headerRow: '1' })
    expect(defaultChoices(SHEETS)).toEqual({
      Orders: { checked: true, kind: 'whole', column: null, headerRow: '1' },
      Notes: { checked: true, kind: 'whole', column: null, headerRow: '1' },
      Dict: { checked: true, kind: 'whole', column: null, headerRow: '1' },
      Extra: { checked: true, kind: 'whole', column: null, headerRow: '1' },
    })
  })
})

describe('choosing and reading the source', () => {
  it('pick_source moves to 读取中 with path and size', () => {
    const state = run(initialWizardState, { type: 'pick_source', path: 'orders.xlsx', size: 1024 })
    expect(state.step).toBe('reading')
    expect(state.sourcePath).toBe('orders.xlsx')
    expect(state.sourceSize).toBe(1024)
  })

  it('pick_source keeps a null size when the picker entry has none', () => {
    const state = run(initialWizardState, { type: 'pick_source', path: 'orders.xlsx', size: null })
    expect(state.sourceSize).toBeNull()
  })

  it('set_source_text keeps the size only for the same path', () => {
    const picked = run(initialWizardState, { type: 'pick_source', path: 'orders.xlsx', size: 1024 })
    const same = run(picked, { type: 'set_source_text', path: 'orders.xlsx' })
    expect(same.sourceSize).toBe(1024)
    const other = run(picked, { type: 'set_source_text', path: 'other.xlsx' })
    expect(other.sourceSize).toBeNull()
    expect(other.sourcePath).toBe('other.xlsx')
  })

  it('analyze_ok lands on 复杂拆分 with default choices', () => {
    const state = run(
      initialWizardState,
      { type: 'pick_source', path: 'orders.xlsx', size: 1024 },
      { type: 'analyze_ok', path: 'orders.xlsx', sheets: SHEETS },
    )
    expect(state.step).toBe('split')
    expect(state.sourcePath).toBe('orders.xlsx')
    expect(state.analyzedSource).toBe('orders.xlsx')
    expect(state.sheets).toEqual(SHEETS)
    expect(state.choices).toEqual(defaultChoices(SHEETS))
    expect(state.error).toBeNull()
  })

  it('analyze_fail returns to 选择文件 with the code; the field keeps the path', () => {
    const state = run(
      initialWizardState,
      { type: 'pick_source', path: 'fake.xlsx', size: null },
      { type: 'analyze_fail', code: 'NOT_A_WORKBOOK' },
    )
    expect(state.step).toBe('source')
    expect(state.sourcePath).toBe('fake.xlsx')
    expect(state.error).toBe('NOT_A_WORKBOOK')
  })

  it('initial_analyze opens on 复杂拆分 with the replayed source', () => {
    const state = run(initialWizardState, { type: 'initial_analyze', path: 'orders.xlsx', sheets: SHEETS })
    expect(state.step).toBe('split')
    expect(state.sourcePath).toBe('orders.xlsx')
    expect(state.analyzedSource).toBe('orders.xlsx')
    expect(state.sheets).toEqual(SHEETS)
    expect(state.choices).toEqual(defaultChoices(SHEETS))
    expect(state.sourceSize).toBeNull()
    expect(state.filePrefix).toBe('')
    expect(state.outputDir).toBe('')
  })

  it('initial_analyze_fail opens on 选择文件 with the error', () => {
    const state = run(initialWizardState, { type: 'initial_analyze_fail', path: 'fake.xlsx', code: 'NOT_A_WORKBOOK' })
    expect(state.step).toBe('source')
    expect(state.sourcePath).toBe('fake.xlsx')
    expect(state.error).toBe('NOT_A_WORKBOOK')
    expect(state.analyzedSource).toBeNull()
  })

  it('re-analyzing the same source keeps the configuration and fills missing choices', () => {
    const filled = analyzed({ type: 'set_kind', sheet: 'Orders', kind: 'column', column: 1 }, {
      type: 'set_file_prefix',
      value: 'q1',
    })
    const again = run(filled, { type: 'analyze_ok', path: 'orders.xlsx', sheets: SHEETS })
    expect(again.filePrefix).toBe('q1')
    expect(choiceOf(again, 'Orders').kind).toBe('column')
    expect(choiceOf(again, 'Orders').column).toBe(1)
    expect(choiceOf(again, 'Extra').checked).toBe(true)
  })
})

describe('sheet choices (spec R31)', () => {
  it('unchecking keeps the configuration; re-checking restores kind, column and header row', () => {
    const state = analyzed(
      { type: 'set_kind', sheet: 'Orders', kind: 'column', column: 1 },
      { type: 'set_header_row', sheet: 'Orders', value: '3' },
      { type: 'set_checked', sheet: 'Orders', checked: false },
    )
    const unchecked = choiceOf(state, 'Orders')
    expect(unchecked.checked).toBe(false)
    expect(unchecked.kind).toBe('column')
    const restored = choiceOf(run(state, { type: 'set_checked', sheet: 'Orders', checked: true }), 'Orders')
    expect(restored.checked).toBe(true)
    expect(restored.kind).toBe('column')
    expect(restored.column).toBe(1)
    expect(restored.headerRow).toBe('3')
  })

  it('set_checked on an unknown sheet leaves the state unchanged', () => {
    const state = analyzed()
    expect(run(state, { type: 'set_checked', sheet: 'Nope', checked: false })).toEqual(state)
  })

  it('check_all sets and clears every choice', () => {
    const half = analyzed(
      { type: 'set_checked', sheet: 'Orders', checked: false },
      { type: 'set_checked', sheet: 'Notes', checked: false },
    )
    const all = run(half, { type: 'check_all', checked: true })
    expect(Object.values(all.choices).every(choice => choice.checked)).toBe(true)
    const none = run(all, { type: 'check_all', checked: false })
    expect(Object.values(none.choices).every(choice => !choice.checked)).toBe(true)
  })

  it('set_kind to column falls back to 0, then to the previous column', () => {
    const fallback = choiceOf(analyzed({ type: 'set_kind', sheet: 'Orders', kind: 'column' }), 'Orders')
    expect(fallback.column).toBe(0)
    const picked = analyzed({ type: 'set_kind', sheet: 'Orders', kind: 'column', column: 2 })
    expect(choiceOf(picked, 'Orders').column).toBe(2)
    const kept = choiceOf(run(picked, { type: 'set_kind', sheet: 'Orders', kind: 'column' }), 'Orders')
    expect(kept.column).toBe(2)
  })

  it('set_kind to whole or copyAll clears the column; back to column starts at 0 again', () => {
    const picked = analyzed({ type: 'set_kind', sheet: 'Orders', kind: 'column', column: 2 })
    const wholeState = run(picked, { type: 'set_kind', sheet: 'Orders', kind: 'whole' })
    expect(choiceOf(wholeState, 'Orders').column).toBeNull()
    const copyAllState = run(picked, { type: 'set_kind', sheet: 'Orders', kind: 'copyAll' })
    expect(choiceOf(copyAllState, 'Orders').column).toBeNull()
    const restartState = run(wholeState, { type: 'set_kind', sheet: 'Orders', kind: 'column' })
    expect(choiceOf(restartState, 'Orders').column).toBe(0)
  })

  it('set_header_row records the input text', () => {
    const state = analyzed({ type: 'set_header_row', sheet: 'Notes', value: '2' })
    expect(choiceOf(state, 'Notes').headerRow).toBe('2')
  })

  it('set_file_prefix records the input text', () => {
    const state = analyzed({ type: 'set_file_prefix', value: 'q1' })
    expect(state.filePrefix).toBe('q1')
  })
})

describe('preview, running and done (spec 状态机)', () => {
  it('estimate_ok moves to 输出预览 and fills an empty output directory only', () => {
    const first = configured()
    expect(first.step).toBe('preview')
    expect(first.outputDir).toBe(defaultOutputDir('orders.xlsx'))
    const custom = run(
      first,
      { type: 'set_output_dir', value: 'out/custom/' },
      { type: 'go_to', step: 'source' },
      { type: 'go_to', step: 'split' },
      { type: 'estimate_ok', estimate: ESTIMATE },
    )
    expect(custom.outputDir).toBe('out/custom/')
  })

  it('validation failures record the code and keep the step', () => {
    const state = configured()
    const invalidated = run(state, { type: 'split_invalid', code: 'INVALID_HEADER_ROW' })
    expect(invalidated.step).toBe(state.step)
    expect(invalidated.error).toBe('INVALID_HEADER_ROW')
    expect(run(state, { type: 'estimate_fail', code: 'ROW_LIMIT_EXCEEDED' }).error).toBe('ROW_LIMIT_EXCEEDED')
    expect(run(state, { type: 'output_invalid', code: 'INVALID_OUTPUT_DIR' }).error).toBe('INVALID_OUTPUT_DIR')
    expect(run(invalidated, { type: 'clear_error' }).error).toBeNull()
  })

  it('set_output_dir records the value', () => {
    const state = configured({ type: 'set_output_dir', value: 'out/q1/' })
    expect(state.outputDir).toBe('out/q1/')
  })

  it('split_start → 执行中 with the trimmed directory; split_ok → 完成', () => {
    const started = run(configured(), { type: 'split_start', outputDir: 'out/custom/' })
    expect(started.step).toBe('running')
    expect(started.outputDir).toBe('out/custom/')
    expect(started.split).toBeNull()
    const ok = run(started, { type: 'split_ok', split: SPLIT })
    expect(ok.step).toBe('done')
    expect(ok.split).toEqual(SPLIT)
  })

  it('split_fail returns to 输出预览 with the code', () => {
    const started = run(configured(), { type: 'split_start', outputDir: 'out/custom/' })
    const failed = run(started, { type: 'split_fail', code: 'SPLIT_CANCELLED' })
    expect(failed.step).toBe('preview')
    expect(failed.error).toBe('SPLIT_CANCELLED')
    expect(failed.estimate).toEqual(ESTIMATE)
  })
})

describe('step navigation (spec E27)', () => {
  it('go_to source from 输出预览 keeps path, choices, prefix and output directory', () => {
    const back = run(configured(), { type: 'go_to', step: 'source' })
    expect(back.step).toBe('source')
    expect(back.sourcePath).toBe('orders.xlsx')
    expect(choiceOf(back, 'Orders').kind).toBe('column')
    expect(back.filePrefix).toBe('q1')
    expect(back.outputDir).toBe('split/orders/')
    expect(back.estimate).toEqual(ESTIMATE)
  })

  it('go_to split from 选择文件 works while the path is still the analysed one', () => {
    const back = run(configured(), { type: 'go_to', step: 'source' })
    expect(run(back, { type: 'go_to', step: 'split' }).step).toBe('split')
    const edited = run(back, { type: 'set_source_text', path: 'other.xlsx' })
    expect(run(edited, { type: 'go_to', step: 'split' }).step).toBe('source')
  })

  it('go_to is a no-op from disallowed steps (E27)', () => {
    const reading = run(initialWizardState, { type: 'pick_source', path: 'orders.xlsx', size: null })
    expect(run(reading, { type: 'go_to', step: 'source' })).toEqual(reading)
    expect(run(reading, { type: 'go_to', step: 'split' })).toEqual(reading)
    const done = run(configured(), { type: 'split_start', outputDir: 'out/custom/' }, { type: 'split_ok', split: SPLIT })
    expect(run(done, { type: 'go_to', step: 'source' })).toEqual(done)
    expect(run(done, { type: 'go_to', step: 'split' })).toEqual(done)
    const running = run(configured(), { type: 'split_start', outputDir: 'out/custom/' })
    expect(run(running, { type: 'go_to', step: 'source' })).toEqual(running)
  })

  it('analyzing another path resets choices to defaults and clears prefix and output directory (E27)', () => {
    const changed = run(
      configured({ type: 'set_output_dir', value: 'out/custom/' }),
      { type: 'go_to', step: 'source' },
      { type: 'set_source_text', path: 'other.xlsx' },
      { type: 'analyze_ok', path: 'other.xlsx', sheets: OTHER_SHEETS },
    )
    expect(changed.step).toBe('split')
    expect(changed.analyzedSource).toBe('other.xlsx')
    expect(changed.choices).toEqual(defaultChoices(OTHER_SHEETS))
    expect(changed.filePrefix).toBe('')
    expect(changed.outputDir).toBe('')
    expect(changed.estimate).toBeNull()
    expect(changed.split).toBeNull()
  })

  it('again from 完成 returns to 复杂拆分 with source, choices, prefix and output directory kept (E27)', () => {
    const done = run(
      configured({ type: 'set_output_dir', value: 'out/custom/' }),
      { type: 'split_start', outputDir: 'out/custom/' },
      { type: 'split_ok', split: SPLIT },
    )
    const again = run(done, { type: 'again' })
    expect(again.step).toBe('split')
    expect(again.estimate).toBeNull()
    expect(again.split).toBeNull()
    expect(again.sourcePath).toBe('orders.xlsx')
    expect(again.filePrefix).toBe('q1')
    expect(again.outputDir).toBe('out/custom/')
    expect(choiceOf(again, 'Orders').kind).toBe('column')
    expect(choiceOf(again, 'Notes').checked).toBe(true)
    expect(again.error).toBeNull()
  })

  it('again outside 完成 is a no-op', () => {
    const state = configured()
    expect(run(state, { type: 'again' })).toEqual(state)
    const started = run(state, { type: 'split_start', outputDir: 'out/custom/' })
    expect(run(started, { type: 'again' })).toEqual(started)
  })
})

describe('default output directory', () => {
  it('defaults to <dir of source>/split/<base>/ and split/<base>/ at the top level', () => {
    expect(defaultOutputDir('orders.xlsx')).toBe('split/orders/')
    expect(defaultOutputDir('a/b/data.xlsx')).toBe('a/b/split/data/')
  })
})
