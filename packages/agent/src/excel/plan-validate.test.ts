import { describe, expect, it } from 'vitest'

import { FakeBytesFs } from './testing/fake-fs.js'
import { duplicateHeaderWorkbookBytes, multiWorkbookBytes } from './testing/samples.js'
import { ExcelError, planSplit, validatePlan } from './index.js'

const ROOT = '/tmp/excel'

async function splitColumn(column: number | string): Promise<unknown> {
  const fs = new FakeBytesFs()
  fs.seedBytes(ROOT, 'dup.xlsx', duplicateHeaderWorkbookBytes())
  return planSplit(fs, ROOT, {
    source: 'dup.xlsx',
    by: { mode: 'column', sheet: 'D', column },
  })
}

describe('column resolution (E4, R8)', () => {
  it('reports AMBIGUOUS_COLUMN with the matching indexes for a duplicate header', async () => {
    await expect(splitColumn('Name')).rejects.toMatchObject({
      code: 'AMBIGUOUS_COLUMN',
      details: { matches: [0, 2] },
    })
  })

  it('reports UNKNOWN_COLUMN for an index beyond the header row', async () => {
    await expect(splitColumn(7)).rejects.toMatchObject({ code: 'UNKNOWN_COLUMN' })
  })

  it('reports UNKNOWN_COLUMN for text with no match', async () => {
    await expect(splitColumn('Nope')).rejects.toMatchObject({ code: 'UNKNOWN_COLUMN' })
  })
})

describe('plan validation (E6, R8)', () => {
  it('rejects an empty rules array as INVALID_PLAN', () => {
    expectError(
      () => validatePlan({ source: 'm.xlsx', by: { mode: 'rules', rules: [] } }),
      'INVALID_PLAN',
    )
  })

  it('rejects copyAll-only rules with NO_SPLIT_RULES', () => {
    expectError(
      () =>
        validatePlan({
          source: 'm.xlsx',
          by: { mode: 'rules', rules: [{ sheet: 'A', copyAll: true }] },
        }),
      'NO_SPLIT_RULES',
    )
  })

  it('rejects two non-copy rules for one sheet with DUPLICATE_RULE', () => {
    try {
      validatePlan({
        source: 'm.xlsx',
        by: {
          mode: 'rules',
          rules: [
            { sheet: 'A', column: 'V' },
            { sheet: 'A', column: 'V' },
          ],
        },
      })
      expect.unreachable('validatePlan should have thrown')
    } catch (error) {
      expect(error).toBeInstanceOf(ExcelError)
      const excelError = error as ExcelError
      expect(excelError.code).toBe('DUPLICATE_RULE')
      expect(excelError.details).toEqual({ sheet: 'A' })
    }
  })

  it('rejects copyAll with a column, pointing at by.rules.0.column', () => {
    try {
      validatePlan({
        source: 'm.xlsx',
        by: { mode: 'rules', rules: [{ sheet: 'A', copyAll: true, column: 'V' }] },
      })
      expect.unreachable('validatePlan should have thrown')
    } catch (error) {
      const excelError = error as ExcelError
      expect(excelError.code).toBe('INVALID_PLAN')
      expect(excelError.details?.path).toBe('by.rules.0.column')
    }
  })

  it('rejects unknown plan keys as INVALID_PLAN', () => {
    try {
      validatePlan({ source: 'm.xlsx', foo: 1, by: { mode: 'sheet' } })
      expect.unreachable('validatePlan should have thrown')
    } catch (error) {
      const excelError = error as ExcelError
      expect(excelError.code).toBe('INVALID_PLAN')
      expect(excelError.details?.path).toBe('foo')
    }
  })

  it('rejects a filePrefix with a path separator', () => {
    try {
      validatePlan({ source: 'm.xlsx', filePrefix: 'a/b', by: { mode: 'sheet' } })
      expect.unreachable('validatePlan should have thrown')
    } catch (error) {
      const excelError = error as ExcelError
      expect(excelError.code).toBe('INVALID_PLAN')
      expect(excelError.details?.path).toBe('filePrefix')
    }
  })

  it('rejects an empty sheets array', () => {
    try {
      validatePlan({ source: 'm.xlsx', by: { mode: 'sheet', sheets: [] } })
      expect.unreachable('validatePlan should have thrown')
    } catch (error) {
      const excelError = error as ExcelError
      expect(excelError.code).toBe('INVALID_PLAN')
      expect(excelError.details?.path).toBe('by.sheets')
    }
  })

  it('normalises a valid plan: default filePrefix, deduped sheets, headerRow defaults', () => {
    const validated = validatePlan({
      source: 'm.xlsx',
      by: {
        mode: 'rules',
        rules: [
          { sheet: 'B', column: 'V', headerRow: 2 },
          { sheet: 'Notes', copyAll: true },
          { sheet: 'Notes', copyAll: true },
        ],
      },
    })
    expect(validated).toEqual({
      source: 'm.xlsx',
      filePrefix: '',
      by: {
        mode: 'rules',
        rules: [{ sheet: 'B', headerRow: 2, column: 'V' }],
        copyAll: ['Notes'],
        whole: [],
      },
    })
    const sheetPlan = validatePlan({ source: 'm.xlsx', by: { mode: 'sheet', sheets: ['B', 'A', 'B'] } })
    expect(sheetPlan.by).toEqual({ mode: 'sheet', sheets: ['B', 'A'] })
  })
})

describe('whole rule validation (E21, R8)', () => {
  function planOf(rules: unknown): unknown {
    return { source: 'm.xlsx', by: { mode: 'rules', rules } }
  }

  function expectWholeError(rules: unknown, code: string, path: string): void {
    try {
      validatePlan(planOf(rules))
      expect.unreachable('validatePlan should have thrown')
    } catch (error) {
      const excelError = error as ExcelError
      expect(excelError.code).toBe(code)
      expect(excelError.details?.path).toBe(path)
    }
  }

  it('rejects a whole rule with a column at by.rules.0.column', () => {
    expectWholeError([{ sheet: 'A', whole: true, column: 'V' }], 'INVALID_PLAN', 'by.rules.0.column')
  })

  it('rejects a whole rule with copyAll at by.rules.0.copyAll', () => {
    expectWholeError([{ sheet: 'A', whole: true, copyAll: true }], 'INVALID_PLAN', 'by.rules.0.copyAll')
  })

  it('rejects a whole rule with headerRow 2 at by.rules.0.headerRow', () => {
    expectWholeError([{ sheet: 'A', whole: true, headerRow: 2 }], 'INVALID_PLAN', 'by.rules.0.headerRow')
  })

  it('rejects a column rule for an already-whole sheet with DUPLICATE_RULE', () => {
    try {
      validatePlan(planOf([{ sheet: 'A', whole: true }, { sheet: 'A', column: 'V' }]))
      expect.unreachable('validatePlan should have thrown')
    } catch (error) {
      const excelError = error as ExcelError
      expect(excelError.code).toBe('DUPLICATE_RULE')
      expect(excelError.details).toEqual({ sheet: 'A' })
    }
  })

  it('answers NO_SPLIT_RULES for copyAll-only rules', () => {
    expectError(() => validatePlan(planOf([{ sheet: 'A', copyAll: true }, { sheet: 'B', copyAll: true }])), 'NO_SPLIT_RULES')
  })

  it('reports UNKNOWN_SHEET for a whole rule naming a missing sheet', async () => {
    const fs = new FakeBytesFs()
    fs.seedBytes(ROOT, 'm.xlsx', multiWorkbookBytes())
    await expect(
      planSplit(fs, ROOT, planOf([{ sheet: 'Nope', whole: true }])),
    ).rejects.toMatchObject({ code: 'UNKNOWN_SHEET', details: { sheet: 'Nope' } })
  })

  it('rejects whole and copyAll together on a later rule at by.rules.1.copyAll', () => {
    expectWholeError(
      [{ sheet: 'A', copyAll: true }, { sheet: 'B', whole: true, copyAll: true }],
      'INVALID_PLAN',
      'by.rules.1.copyAll',
    )
  })

  it('tolerates a literal headerRow of 1 as if omitted', () => {
    const withRow = validatePlan(planOf([{ sheet: 'A', whole: true, headerRow: 1 }]))
    const withoutRow = validatePlan(planOf([{ sheet: 'A', whole: true }]))
    expect(withRow).toEqual(withoutRow)
  })
})

function expectError(run: () => unknown, code: string): void {
  try {
    run()
    expect.unreachable(`expected ${code}`)
  } catch (error) {
    expect((error as ExcelError).code).toBe(code)
  }
}
