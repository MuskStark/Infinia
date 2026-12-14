import { describe, expect, it } from 'vitest'

import { buildWorkbookBytes, type FixtureCell } from './testing/fixture-workbook.js'
import { partText, rowNumbers, runSplitOutputs, type SplitRun } from './testing/outputs.js'
import { formulaOrdersWorkbookBytes, ordersWorkbookBytes } from './testing/samples.js'

function zipOf(run: SplitRun, name: string): Record<string, Uint8Array> {
  const zip = run.zips.get(name)
  if (zip === undefined) throw new Error(`missing output file: ${name}`)
  return zip
}

function c(value: FixtureCell['value'], overrides?: Omit<FixtureCell, 'value'>): FixtureCell {
  return { value, ...overrides }
}

describe('format preservation in a rows sheet (E7)', async () => {
  const run = await runSplitOutputs('orders.xlsx', ordersWorkbookBytes(), {
    filePrefix: 'q1',
    by: { mode: 'column', sheet: 'Orders', column: 'Region' },
  })

  it('keeps merge, clipped ranges, hyperlink and freeze pane in East', () => {
    const sheet = partText(zipOf(run, 'q1_orders_East.xlsx'), 'xl/worksheets/sheet1.xml')
    expect(sheet).toContain('<mergeCell ref="A2:A3"/>')
    expect(sheet).toContain('sqref="A2:C3"')
    expect(sheet).toContain('sqref="B2:B3"')
    expect(sheet).toContain('<hyperlink ref="C2"')
    expect(sheet).toContain('<pane ')
    const rels = partText(zipOf(run, 'q1_orders_East.xlsx'), 'xl/worksheets/_rels/sheet1.xml.rels')
    expect(rels.match(/<Relationship /g)).toHaveLength(1)
    expect(rels).toContain('Target="https://example.com/x"')
  })

  it('clips to the single copied row in INVALID without merge and hyperlink', () => {
    const sheet = partText(zipOf(run, 'q1_orders_INVALID.xlsx'), 'xl/worksheets/sheet1.xml')
    expect(sheet).toContain('sqref="A2:C2"')
    expect(sheet).toContain('sqref="B2:B2"')
    expect(sheet).not.toContain('<mergeCell')
    expect(sheet).not.toContain('<hyperlink')
    expect(zipOf(run, 'q1_orders_INVALID.xlsx')['xl/worksheets/_rels/sheet1.xml.rels']).toBeUndefined()
  })

  it('recomputes counts and clips the autofilter and dimension', () => {
    const east = partText(zipOf(run, 'q1_orders_East.xlsx'), 'xl/worksheets/sheet1.xml')
    // The B8:B9 validation lies entirely on dropped rows and disappears.
    expect(east).toContain('<dataValidations count="1">')
    expect(east).not.toContain('B8:B9')
    expect(east).toContain('ref="A1:C3"')
    expect(east).toContain('<dimension ref="A1:C3"/>')
  })

  it('drops a merge that clips to one row and one column, clips multi-column merges', async () => {
    const bytes = buildWorkbookBytes({
      sheets: [
        {
          name: 'M',
          merges: ['A2:A3', 'B2:D3'],
          rows: [[c('K')], null],
          sparseRows: [{ number: 3, cells: [c('x')] }],
        },
      ],
    })
    const mergeRun = await runSplitOutputs('m.xlsx', bytes, {
      by: { mode: 'column', sheet: 'M', column: 'K' },
    })
    const sheet = partText(zipOf(mergeRun, 'm_x.xlsx'), 'xl/worksheets/sheet1.xml')
    expect(rowNumbers(sheet)).toEqual([1, 2])
    expect(sheet).toContain('<mergeCell ref="B2:D2"/>')
    expect(sheet).not.toContain('A2:A3')
  })

  it('renumbers cell references with multi-letter columns like AA12', async () => {
    const bytes = buildWorkbookBytes({
      sheets: [
        {
          name: 'S',
          rows: [[c('K')], [c('east'), c('p2', { ref: 'AA2' })]],
          sparseRows: [{ number: 12, cells: [c('east'), c('p12', { ref: 'AA12' })] }],
        },
      ],
    })
    const aaRun = await runSplitOutputs('s.xlsx', bytes, {
      by: { mode: 'column', sheet: 'S', column: 'K' },
    })
    const sheet = partText(zipOf(aaRun, 's_east.xlsx'), 'xl/worksheets/sheet1.xml')
    expect(rowNumbers(sheet)).toEqual([1, 2, 3])
    expect(sheet).toContain('<c r="AA2"')
    expect(sheet).toContain('<c r="AA3"')
    expect(sheet).not.toContain('AA12')
  })
})

describe('formula removal (E8, R17)', async () => {
  const run = await runSplitOutputs('orders.xlsx', formulaOrdersWorkbookBytes(), {
    filePrefix: 'q1',
    by: { mode: 'column', sheet: 'Orders', column: 'Region' },
  })

  it('keeps cached values and drops every formula element', () => {
    const east = partText(zipOf(run, 'q1_orders_East.xlsx'), 'xl/worksheets/sheet1.xml')
    expect(east).toContain('<c r="D2"><v>200</v></c>')
    for (const zip of run.zips.values()) {
      expect(partText(zip, 'xl/worksheets/sheet1.xml')).not.toMatch(/<f[ >]/)
    }
  })

  it('leaves a cached-value-less formula cell empty and styled', () => {
    const invalid = partText(zipOf(run, 'q1_orders_INVALID.xlsx'), 'xl/worksheets/sheet1.xml')
    expect(invalid).toContain('<c r="D2" s="1"/>')
    expect(invalid).not.toContain('t="str"')
  })

  it('empties shared-formula slave cells in whole copies', async () => {
    const wholeRun = await runSplitOutputs('orders.xlsx', formulaOrdersWorkbookBytes(), {
      by: { mode: 'sheet' },
    })
    const notes = partText(zipOf(wholeRun, 'Notes.xlsx'), 'xl/worksheets/sheet1.xml')
    expect(notes).not.toMatch(/<f[ >]/)
    expect(notes).toContain('<c r="A4"/>')
    expect(notes).toContain('<row r="2"/>')
  })

  it('writes no recalculation marker into the workbook', () => {
    for (const zip of run.zips.values()) {
      const workbook = partText(zip, 'xl/workbook.xml')
      expect(workbook).toContain('<calcPr calcId="191029"/>')
      expect(workbook).not.toContain('fullCalcOnLoad')
    }
  })
})

describe('empty value elements (follow-up)', async () => {
  const bytes = buildWorkbookBytes({
    sheets: [
      {
        name: 'V',
        rows: [[c('K')], [c('east'), { value: '', formula: 'B2*2', rawValue: '', ref: 'D2' }]],
        sparseRows: [
          {
            number: 9,
            cells: [
              { value: 0, ref: 'B9', rawValue: '' },
              { value: 0, ref: 'C9', rawValue: ' ' },
            ],
          },
        ],
      },
    ],
  })

  it('ends a formula cell with an empty cached value as an empty cell', async () => {
    const run = await runSplitOutputs('v.xlsx', bytes, {
      by: { mode: 'column', sheet: 'V', column: 'K' },
    })
    const sheet = partText(zipOf(run, 'v_east.xlsx'), 'xl/worksheets/sheet1.xml')
    expect(sheet).toContain('<c r="D2"/>')
    expect(sheet).not.toContain('<v />')
  })

  it('drops an empty value element in a whole-sheet copy', async () => {
    const run = await runSplitOutputs('v.xlsx', bytes, { by: { mode: 'sheet' } })
    const sheet = partText(zipOf(run, 'V.xlsx'), 'xl/worksheets/sheet1.xml')
    expect(sheet).toContain('<c r="B9"/>')
    expect(sheet).not.toContain('<v />')
  })

  it('treats a whitespace-only value element as empty', async () => {
    const run = await runSplitOutputs('v.xlsx', bytes, { by: { mode: 'sheet' } })
    const sheet = partText(zipOf(run, 'V.xlsx'), 'xl/worksheets/sheet1.xml')
    expect(sheet).toContain('<c r="C9"/>')
    expect(sheet).not.toContain('<v> </v>')
  })
})
