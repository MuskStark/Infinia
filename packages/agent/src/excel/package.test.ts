import { describe, expect, it } from 'vitest'
import { unzipSync } from 'fflate'

import { ordersWorkbookBytes, multiWorkbookBytes } from './testing/samples.js'
import { partText, rowNumbers, runSplitOutputs, type SplitRun } from './testing/outputs.js'

function zipOf(run: SplitRun, name: string): Record<string, Uint8Array> {
  const zip = run.zips.get(name)
  if (zip === undefined) throw new Error(`missing output file: ${name}`)
  return zip
}

describe('sheet mode output package (E2)', async () => {
  const run = await runSplitOutputs('orders.xlsx', ordersWorkbookBytes(), {
    by: { mode: 'sheet' },
  })

  it('writes exactly Orders.xlsx and Notes.xlsx into split/orders', () => {
    expect(run.result.outputDir).toBe('split/orders')
    expect(run.result.files).toEqual(['Notes.xlsx', 'Orders.xlsx'])
    expect([...run.zips.keys()].sort()).toEqual(['Notes.xlsx', 'Orders.xlsx'])
  })

  it('keeps the whole Orders sheet verbatim when nothing must change', () => {
    const source = unzipSync(ordersWorkbookBytes())
    const out = partText(zipOf(run, 'Orders.xlsx'), 'xl/worksheets/sheet1.xml')
    expect(out).toBe(partText(source, 'xl/worksheets/sheet1.xml'))
    // The emitted blank source row survives a whole copy.
    expect(out).toContain('<row r="5"/>')
  })

  it('copies styles, shared strings and theme byte for byte', () => {
    const source = unzipSync(ordersWorkbookBytes())
    const out = zipOf(run, 'Orders.xlsx')
    expect(out['xl/styles.xml']).toEqual(source['xl/styles.xml'])
    expect(out['xl/sharedStrings.xml']).toEqual(source['xl/sharedStrings.xml'])
    expect(out['xl/theme/theme1.xml']).toEqual(source['xl/theme/theme1.xml'])
  })

  it('unzips to exactly the expected part list', () => {
    const base = [
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/sharedStrings.xml',
      'xl/theme/theme1.xml',
      'xl/worksheets/sheet1.xml',
    ]
    // Orders keeps its hyperlink, so it also carries the sheet rels part.
    expect(Object.keys(zipOf(run, 'Orders.xlsx')).sort()).toEqual(
      [...base, 'xl/worksheets/_rels/sheet1.xml.rels'].sort(),
    )
    expect(Object.keys(zipOf(run, 'Notes.xlsx')).sort()).toEqual(base.sort())
  })

  it('starts every generated part with the XML declaration', () => {
    const zip = zipOf(run, 'Orders.xlsx')
    for (const part of [
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/worksheets/sheet1.xml',
    ]) {
      expect(partText(zip, part).startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>')).toBe(true)
    }
  })

  it('rebuilds the workbook, its rels and the content types', () => {
    const zip = zipOf(run, 'Orders.xlsx')
    const workbook = partText(zip, 'xl/workbook.xml')
    expect(workbook).toContain('<sheet name="Orders" sheetId="1" r:id="rId1"/>')
    expect(workbook).toContain('<calcPr calcId="191029"/>')
    expect(workbook).not.toContain('fullCalcOnLoad')
    expect(workbook).not.toContain('definedName')
    const rels = partText(zip, 'xl/_rels/workbook.xml.rels')
    expect(rels).toMatch(/Id="rId1"[^>]*Target="worksheets\/sheet1\.xml"/)
    expect(rels).toMatch(/Id="rId2"[^>]*Target="styles\.xml"/)
    expect(rels).toMatch(/Id="rId3"[^>]*Target="sharedStrings\.xml"/)
    expect(rels).toMatch(/Id="rId4"[^>]*Target="theme\/theme1\.xml"/)
    const types = partText(zip, '[Content_Types].xml')
    for (const part of [
      '/xl/workbook.xml',
      '/xl/worksheets/sheet1.xml',
      '/xl/styles.xml',
      '/xl/sharedStrings.xml',
      '/xl/theme/theme1.xml',
    ]) {
      expect(types).toContain(`PartName="${part}"`)
    }
    const officeRel = partText(zip, '_rels/.rels')
    expect(officeRel).toMatch(/Target="xl\/workbook\.xml"/)
  })
})

describe('column mode rows and renumbering (E3)', async () => {
  const run = await runSplitOutputs('orders.xlsx', ordersWorkbookBytes(), {
    filePrefix: 'q1',
    by: { mode: 'column', sheet: 'Orders', column: 'Region' },
  })

  it('writes the three key files in name order', () => {
    expect(run.result.files).toEqual([
      'q1_orders_East.xlsx',
      'q1_orders_INVALID.xlsx',
      'q1_orders_West.xlsx',
    ])
  })

  it('renumbers East data rows right behind the header row', () => {
    const sheet = partText(zipOf(run, 'q1_orders_East.xlsx'), 'xl/worksheets/sheet1.xml')
    expect(rowNumbers(sheet)).toEqual([1, 2, 3])
  })

  it('keeps one data row each for West and INVALID', () => {
    expect(rowNumbers(partText(zipOf(run, 'q1_orders_West.xlsx'), 'xl/worksheets/sheet1.xml'))).toEqual([1, 2])
    expect(rowNumbers(partText(zipOf(run, 'q1_orders_INVALID.xlsx'), 'xl/worksheets/sheet1.xml'))).toEqual([1, 2])
  })

  it('never emits the blank source row', () => {
    for (const zip of run.zips.values()) {
      expect(partText(zip, 'xl/worksheets/sheet1.xml')).not.toContain('<row r="5"')
    }
  })
})

describe('rules mode package (E5)', async () => {
  const run = await runSplitOutputs('multi.xlsx', multiWorkbookBytes(), {
    by: {
      mode: 'rules',
      rules: [
        { sheet: 'A', column: 'City' },
        { sheet: 'B', column: 'City', headerRow: 1 },
        { sheet: 'Notes2', copyAll: true },
      ],
    },
  })

  it('lists A, B and Notes2 in plan order with matching rels (multi_Paris)', () => {
    const zip = zipOf(run, 'multi_Paris.xlsx')
    const workbook = partText(zip, 'xl/workbook.xml')
    expect(workbook).toContain('<sheet name="A" sheetId="1" r:id="rId1"/>')
    expect(workbook).toContain('<sheet name="B" sheetId="2" r:id="rId2"/>')
    expect(workbook).toContain('<sheet name="Notes2" sheetId="3" r:id="rId3"/>')
    const rels = partText(zip, 'xl/_rels/workbook.xml.rels')
    expect(rels).toMatch(/Id="rId1"[^>]*Target="worksheets\/sheet1\.xml"/)
    expect(rels).toMatch(/Id="rId2"[^>]*Target="worksheets\/sheet2\.xml"/)
    expect(rels).toMatch(/Id="rId3"[^>]*Target="worksheets\/sheet3\.xml"/)
    expect(rels).toMatch(/Id="rId4"[^>]*Target="styles\.xml"/)
    expect(rels).toMatch(/Id="rId5"[^>]*Target="sharedStrings\.xml"/)
  })

  it('keeps only the own rows of A and B and the whole Notes2 sheet', () => {
    const zip = zipOf(run, 'multi_Paris.xlsx')
    expect(rowNumbers(partText(zip, 'xl/worksheets/sheet1.xml'))).toEqual([1, 2])
    expect(rowNumbers(partText(zip, 'xl/worksheets/sheet2.xml'))).toEqual([1, 2])
    expect(rowNumbers(partText(zip, 'xl/worksheets/sheet3.xml'))).toEqual([1, 2])
  })

  it('gives every output the copyAll sheet and the parts it keeps', () => {
    const rome = zipOf(run, 'multi_Rome.xlsx')
    expect(partText(rome, 'xl/workbook.xml')).toContain('name="Notes2"')
    expect(rowNumbers(partText(rome, 'xl/worksheets/sheet1.xml'))).toEqual([1, 2])
    const types = partText(zipOf(run, 'multi_Paris.xlsx'), '[Content_Types].xml')
    for (const part of [
      '/xl/workbook.xml',
      '/xl/worksheets/sheet1.xml',
      '/xl/worksheets/sheet2.xml',
      '/xl/worksheets/sheet3.xml',
      '/xl/styles.xml',
      '/xl/sharedStrings.xml',
    ]) {
      expect(types).toContain(`PartName="${part}"`)
    }
    expect(types).not.toContain('/xl/theme/')
  })
})
