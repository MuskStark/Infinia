import { describe, expect, it } from 'vitest'

import { FakeBytesFs } from './testing/fake-fs.js'
import {
  collisionWorkbookBytes,
  date1904WorkbookBytes,
  datesWorkbookBytes,
  multiWorkbookBytes,
  ordersWorkbookBytes,
  sparseBigWorkbookBytes,
} from './testing/samples.js'
import { estimateFromPlan, planSplit, type SplitPlan } from './index.js'

const ROOT = '/tmp/excel'

async function splitOf(source: string, bytes: Uint8Array, by: unknown): Promise<SplitPlan> {
  const fs = new FakeBytesFs()
  fs.seedBytes(ROOT, source, bytes)
  return planSplit(fs, ROOT, { source, by })
}

describe('rules with copyAll (E5)', () => {
  const plan = {
    mode: 'rules',
    rules: [
      { sheet: 'A', column: 'City' },
      { sheet: 'B', column: 'City', headerRow: 1 },
      { sheet: 'Notes2', copyAll: true },
    ],
  }

  it('merges equal keys across sheets and appends the copyAll sheet everywhere', async () => {
    const split = await splitOf('multi.xlsx', multiWorkbookBytes(), plan)
    const paris = split.files.find((file) => file.name === 'multi_Paris.xlsx')
    expect(paris?.sheets).toEqual([
      { kind: 'rows', source: 'A', headerRows: 1, dataRows: [2] },
      { kind: 'rows', source: 'B', headerRows: 1, dataRows: [2] },
      { kind: 'whole', source: 'Notes2' },
    ])
    expect(split.files.map((file) => file.name)).toEqual([
      'multi_Oslo.xlsx',
      'multi_Paris.xlsx',
      'multi_Rome.xlsx',
    ])
    // The copyAll sheet reaches every file, whatever its rows sheets are.
    expect(split.files[0]?.sheets[1]).toEqual({ kind: 'whole', source: 'Notes2' })
    expect(split.files[2]?.sheets[1]).toEqual({ kind: 'whole', source: 'Notes2' })
  })

  it('merges keys that sanitise to the same file name, rows ascending', async () => {
    const split = await splitOf('multi.xlsx', collisionWorkbookBytes(), {
      mode: 'rules',
      rules: [{ sheet: 'A', column: 'City' }],
    })
    expect(split.files.map((file) => file.name)).toEqual(['multi_Paris.xlsx', 'multi_a_b.xlsx'])
    expect(split.files[1]?.sheets[0]).toEqual({
      kind: 'rows',
      source: 'A',
      headerRows: 1,
      dataRows: [2, 3],
    })
  })
})

describe('whole rules (E20)', () => {
  const plan = {
    mode: 'rules',
    rules: [{ sheet: 'A', column: 'City' }, { sheet: 'Notes2', whole: true }],
  }

  it('writes the whole sheet into one file named after it, beside the key files', async () => {
    const split = await splitOf('multi.xlsx', multiWorkbookBytes(), plan)
    expect(split.files.map((file) => file.name)).toEqual([
      'Notes2.xlsx',
      'multi_Paris.xlsx',
      'multi_Rome.xlsx',
    ])
    expect(split.files[0]?.sheets).toEqual([{ kind: 'whole', source: 'Notes2' }])
    const sheetsOf = (name: string): SplitPlan['files'][number]['sheets'] | undefined =>
      split.files.find((candidate) => candidate.name === name)?.sheets
    expect(sheetsOf('multi_Paris.xlsx')).toEqual([{ kind: 'rows', source: 'A', headerRows: 1, dataRows: [2] }])
    expect(sheetsOf('multi_Rome.xlsx')).toEqual([{ kind: 'rows', source: 'A', headerRows: 1, dataRows: [3] }])
  })

  it('estimates three files in the same order', async () => {
    const split = await splitOf('multi.xlsx', multiWorkbookBytes(), plan)
    expect(estimateFromPlan(split)).toEqual({
      fileCount: 3,
      files: [
        { name: 'Notes2.xlsx', sheetCount: 1, rows: 1 },
        { name: 'multi_Paris.xlsx', sheetCount: 1, rows: 1 },
        { name: 'multi_Rome.xlsx', sheetCount: 1, rows: 1 },
      ],
      truncated: false,
    })
  })

  it('appends a copyAll sheet to the whole-sheet files too, last', async () => {
    const split = await splitOf('multi.xlsx', multiWorkbookBytes(), {
      mode: 'rules',
      rules: [...plan.rules, { sheet: 'B', copyAll: true }],
    })
    expect(split.files).toHaveLength(3)
    for (const file of split.files) {
      expect(file.sheets[file.sheets.length - 1]).toEqual({ kind: 'whole', source: 'B' })
    }
    const paris = split.files.find((file) => file.name === 'multi_Paris.xlsx')
    expect(paris?.sheets).toEqual([
      { kind: 'rows', source: 'A', headerRows: 1, dataRows: [2] },
      { kind: 'whole', source: 'B' },
    ])
  })

  it('rejects a whole sheet over the row cap with its name (R6)', async () => {
    await expect(
      splitOf('big.xlsx', sparseBigWorkbookBytes(), {
        mode: 'rules',
        rules: [{ sheet: 'Big', whole: true }],
      }),
    ).rejects.toMatchObject({ code: 'ROW_LIMIT_EXCEEDED', details: { sheet: 'Big' } })
  })
})

describe('date group keys (E9, R11)', () => {
  it('renders date-time serials through their styles', async () => {
    const split = await splitOf('dates.xlsx', datesWorkbookBytes(), {
      mode: 'column',
      sheet: 'Data',
      column: 'D',
    })
    const names = split.files.map((file) => file.name)
    expect(names).toContain('dates_2024-03-01.xlsx')
    expect(names).toContain('dates_2024-03-01 10_30_00.xlsx')
    expect(names).toContain('dates_10_30_00.xlsx')
    expect(names).toContain('dates_2024-03-02.xlsx')
    // The plain-numeric style keeps the serial digits (R11, no localisation).
    expect(names).toContain('dates_45352.4375.xlsx')
    expect(names).toHaveLength(5)
  })

  it('shifts serials by 1462 days in a date1904 workbook', async () => {
    const split = await splitOf('1904.xlsx', date1904WorkbookBytes(), {
      mode: 'column',
      sheet: 'D',
      column: 'D',
    })
    expect(split.files.map((file) => file.name)).toEqual(['1904_2024-03-01.xlsx'])
  })
})

describe('estimate (E10, R19)', () => {
  it('returns the exact spec result and never writes', async () => {
    const fs = new FakeBytesFs()
    fs.seedBytes(ROOT, 'orders.xlsx', ordersWorkbookBytes())
    const plan = await planSplit(fs, ROOT, {
      source: 'orders.xlsx',
      filePrefix: 'q1',
      by: { mode: 'column', sheet: 'Orders', column: 'Region' },
    })
    expect(estimateFromPlan(plan)).toEqual({
      fileCount: 3,
      files: [
        { name: 'q1_orders_East.xlsx', sheetCount: 1, rows: 2 },
        { name: 'q1_orders_INVALID.xlsx', sheetCount: 1, rows: 1 },
        { name: 'q1_orders_West.xlsx', sheetCount: 1, rows: 1 },
      ],
      truncated: false,
    })
    expect(fs.calls.some((call) => call.startsWith('write'))).toBe(false)
  })

  it('counts whole-sheet copies by rowCount and caps the list at 500', () => {
    const files = (count: number): SplitPlan['files'] =>
      Array.from({ length: count }, (_item, index) => ({
        name: `f${String(index).padStart(4, '0')}.xlsx`,
        sheets: [{ kind: 'whole' as const, source: 'Notes' }],
      }))
    const plan: SplitPlan = {
      source: 'orders.xlsx',
      sourceBase: 'orders',
      filePrefix: '',
      files: files(501),
      sheets: { Notes: { name: 'Notes', rowCount: 7 } },
    }
    const estimate = estimateFromPlan(plan)
    expect(estimate.fileCount).toBe(501)
    expect(estimate.files).toHaveLength(500)
    expect(estimate.truncated).toBe(true)
    expect(estimate.files[0]).toEqual({ name: 'f0000.xlsx', sheetCount: 1, rows: 7 })
  })

  it('plans a sheet split as one whole-sheet file per sheet', async () => {
    const split = await splitOf('orders.xlsx', ordersWorkbookBytes(), { mode: 'sheet' })
    expect(split.files.map((file) => file.name)).toEqual(['Notes.xlsx', 'Orders.xlsx'])
    expect(split.files[1]?.sheets).toEqual([{ kind: 'whole', source: 'Orders' }])
    const estimate = estimateFromPlan(split)
    expect(estimate.files).toEqual([
      { name: 'Notes.xlsx', sheetCount: 1, rows: 1 },
      { name: 'Orders.xlsx', sheetCount: 1, rows: 5 },
    ])
  })
})

describe('row limit (E14, R6)', () => {
  it('rejects a sheet over 500 000 rows with the sheet name', async () => {
    await expect(
      splitOf('big.xlsx', sparseBigWorkbookBytes(), { mode: 'sheet', sheets: ['Big'] }),
    ).rejects.toMatchObject({ code: 'ROW_LIMIT_EXCEEDED', details: { sheet: 'Big' } })
  })
})

describe('unknown sheets', () => {
  it('rejects an unknown sheet name with details.sheet', async () => {
    await expect(
      splitOf('orders.xlsx', ordersWorkbookBytes(), { mode: 'sheet', sheets: ['Nope'] }),
    ).rejects.toMatchObject({ code: 'UNKNOWN_SHEET', details: { sheet: 'Nope' } })
  })
})
