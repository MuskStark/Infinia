// 〔specs/excel R-fixes 2026-12-13 · 代码审查〕: a workbook may name a sheet
// `__proto__`; the choices records must keep it as a plain own property
// (null-prototype objects) instead of writing the object prototype.
import { describe, expect, it } from 'vitest'

import {
  defaultChoices,
  defaultChoice,
  initialWizardState,
  reducer,
  type WizardState,
} from './state.js'
import type { SheetInfo } from './types.js'

const PROTO_SHEET: SheetInfo = { name: '__proto__', columns: [{ index: 0, header: '甲' }, { index: 1, header: '乙' }] }
const NORMAL_SHEET: SheetInfo = { name: 'Sheet1', columns: [{ index: 0, header: 'A' }, { index: 1, header: 'B' }] }

const stateWith = (overrides: Partial<WizardState>): WizardState => ({ ...initialWizardState, ...overrides })

describe('choices records resist __proto__ sheet names', () => {
  it('defaultChoices keeps the sheet as an own key on a null prototype', () => {
    const choices = defaultChoices([PROTO_SHEET, NORMAL_SHEET])
    expect(Object.getPrototypeOf(choices)).toBeNull()
    expect(Object.prototype.hasOwnProperty.call(choices, '__proto__')).toBe(true)
    expect(choices['__proto__']).toEqual(defaultChoice())
    expect(choices['Sheet1']).toEqual(defaultChoice())
    // No prototype pollution leaked anywhere.
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect((Object.prototype as unknown as Record<string, unknown>).infiniaPolluted).toBeUndefined()
  })

  it('analyze_ok on the same source keeps a later __proto__ sheet on a null prototype', () => {
    const first = reducer(stateWith({ analyzedSource: '/a.xlsx', sourcePath: '/a.xlsx' }), {
      type: 'analyze_ok',
      path: '/a.xlsx',
      sheets: [NORMAL_SHEET],
    })
    const second = reducer(first, {
      type: 'analyze_ok',
      path: '/a.xlsx',
      sheets: [NORMAL_SHEET, PROTO_SHEET],
    })
    expect(Object.getPrototypeOf(second.choices)).toBeNull()
    expect(Object.prototype.hasOwnProperty.call(second.choices, '__proto__')).toBe(true)
    expect(second.choices['__proto__']).toEqual(defaultChoice())
    expect(second.choices['Sheet1']).toEqual(defaultChoice())
  })

  it('check_all toggles the __proto__ sheet like any other', () => {
    const analyzed = reducer(stateWith({ analyzedSource: '/a.xlsx', sourcePath: '/a.xlsx' }), {
      type: 'analyze_ok',
      path: '/a.xlsx',
      sheets: [PROTO_SHEET, NORMAL_SHEET],
    })
    const unchecked = reducer(analyzed, { type: 'check_all', checked: false })
    expect(Object.getPrototypeOf(unchecked.choices)).toBeNull()
    expect(unchecked.choices['__proto__']?.checked).toBe(false)
    expect(unchecked.choices['Sheet1']?.checked).toBe(false)
    const rechecked = reducer(unchecked, { type: 'check_all', checked: true })
    expect(rechecked.choices['__proto__']?.checked).toBe(true)
  })

  it('per-sheet edits stay own-property writes for a __proto__ sheet', () => {
    const analyzed = reducer(stateWith({ analyzedSource: '/a.xlsx', sourcePath: '/a.xlsx' }), {
      type: 'analyze_ok',
      path: '/a.xlsx',
      sheets: [PROTO_SHEET],
    })
    const edited = reducer(analyzed, { type: 'set_header_row', sheet: '__proto__', value: '2' })
    expect(edited.choices['__proto__']?.headerRow).toBe('2')
    expect((Object.prototype as unknown as Record<string, unknown>).headerRow).toBeUndefined()
  })
})
