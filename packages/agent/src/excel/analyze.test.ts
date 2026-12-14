import { describe, expect, it } from 'vitest'

import { FakeBytesFs } from './testing/fake-fs.js'
import { buildWorkbookBytes } from './testing/fixture-workbook.js'
import { ordersWorkbookBytes, shapesWorkbookBytes } from './testing/samples.js'
import { analyzeWorkbook } from './index.js'

const ROOT = '/tmp/excel'

describe('analyzeWorkbook (E1)', () => {
  it('lists sheets and row-1 columns in workbook order', async () => {
    const fs = new FakeBytesFs()
    fs.seedBytes(ROOT, 'orders.xlsx', ordersWorkbookBytes())
    const result = await analyzeWorkbook(fs, ROOT, 'orders.xlsx')
    expect(result.source).toBe('orders.xlsx')
    expect(result.sheets).toEqual([
      {
        name: 'Orders',
        columns: [
          { index: 0, header: 'Region' },
          { index: 1, header: 'Amount' },
          { index: 2, header: 'Date' },
        ],
        rowCount: 5,
      },
      { name: 'Notes', columns: [{ index: 0, header: 'Meeting notes' }], rowCount: 1 },
    ])
  })
})

describe('cell text and entities (R10)', () => {
  it('round-trips an entity-encoded sheet name', async () => {
    const fs = new FakeBytesFs()
    fs.seedBytes(
      ROOT,
      'named.xlsx',
      buildWorkbookBytes({ sheets: [{ name: 'A&B <x>', rows: [[{ value: 'v' }]] }] }),
    )
    const result = await analyzeWorkbook(fs, ROOT, 'named.xlsx')
    expect(result.sheets.map((sheet) => sheet.name)).toEqual(['A&B <x>'])
  })

  it('renders inline strings, booleans, errors, cached formula strings and rich runs', async () => {
    const fs = new FakeBytesFs()
    fs.seedBytes(ROOT, 'shapes.xlsx', shapesWorkbookBytes())
    const result = await analyzeWorkbook(fs, ROOT, 'shapes.xlsx')
    expect(result.sheets[0]?.columns.map((column) => column.header)).toEqual([
      'In A',
      'TRUE',
      '#DIV/0!',
      'cached',
      'Hello World',
      'ABC & <D>',
    ])
  })

  it('numbers render as plain digits with -0 normalised', async () => {
    const fs = new FakeBytesFs()
    fs.seedBytes(
      ROOT,
      'numbers.xlsx',
      buildWorkbookBytes({ sheets: [{ name: 'N', rows: [[{ value: -0 }, { value: 1.5 }]] }] }),
    )
    const result = await analyzeWorkbook(fs, ROOT, 'numbers.xlsx')
    expect(result.sheets[0]?.columns.map((column) => column.header)).toEqual(['0', '1.5'])
  })
})
