import { describe, expect, it } from 'vitest'

import { FakeBytesFs } from './testing/fake-fs.js'
import { ordersWorkbookBytes } from './testing/samples.js'
import { planSplit } from './index.js'

const ROOT = '/tmp/excel'

/** E3's plan: split `orders.xlsx` by the `Region` column with prefix `q1`. */
function regionPlan(column: number | string): unknown {
  return {
    source: 'orders.xlsx',
    filePrefix: 'q1',
    by: { mode: 'column', sheet: 'Orders', column },
  }
}

async function splitRegion(column: number | string) {
  const fs = new FakeBytesFs()
  fs.seedBytes(ROOT, 'orders.xlsx', ordersWorkbookBytes())
  return planSplit(fs, ROOT, regionPlan(column))
}

describe('column split and grouping keys (E3)', () => {
  it('produces East/INVALID/West files in name order with the right rows', async () => {
    const split = await splitRegion('Region')
    expect(split.sourceBase).toBe('orders')
    expect(split.filePrefix).toBe('q1')
    expect(split.files.map((file) => file.name)).toEqual([
      'q1_orders_East.xlsx',
      'q1_orders_INVALID.xlsx',
      'q1_orders_West.xlsx',
    ])
    expect(split.files[0]?.sheets).toEqual([
      { kind: 'rows', source: 'Orders', headerRows: 1, dataRows: [2, 3] },
    ])
    expect(split.files[1]?.sheets).toEqual([
      { kind: 'rows', source: 'Orders', headerRows: 1, dataRows: [6] },
    ])
    expect(split.files[2]?.sheets).toEqual([
      { kind: 'rows', source: 'Orders', headerRows: 1, dataRows: [4] },
    ])
    expect(split.sheets.Orders).toEqual({ name: 'Orders', rowCount: 5 })
    expect(split.sheets.Notes).toEqual({ name: 'Notes', rowCount: 1 })
  })

  it('treats column 0 and " Region " as the same plan', async () => {
    expect(await splitRegion(0)).toEqual(await splitRegion(' Region '))
  })
})
