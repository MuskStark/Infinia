/**
 * Shared sample workbooks for the excel tests (specs/excel/SPEC.md examples):
 * `orders.xlsx` exactly as the spec's sample describes, the E4 duplicate
 * header fixture, the E5 `multi.xlsx`, and E9's date fixtures.
 */

import { buildWorkbookBytes, type FixtureCell, type FixtureWorkbook } from './fixture-workbook.js'

/** 1900 date-system serial of an ISO day, plus an optional day fraction. */
export function serialOf(iso: string, fraction = 0): number {
  return (Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000 + fraction
}

function cell(value: FixtureCell['value'], overrides?: Omit<FixtureCell, 'value'>): FixtureCell {
  return { value, ...overrides }
}

/** The spec's sample workbook: Orders (with a blank row 5) plus Notes. */
export function ordersWorkbookBytes(): Uint8Array {
  const fixture: FixtureWorkbook = {
    sheets: [
      {
        name: 'Orders',
        freezeRows: 1,
        dimension: 'A1:C6',
        autoFilter: 'A1:C6',
        merges: ['A2:A3'],
        dataValidations: [{ range: 'B2:B6', formula1: '"a,b,c"' }, { range: 'B8:B9' }],
        hyperlinks: [{ ref: 'C2', target: 'https://example.com/x' }],
        conditionalFormatting: [{ range: 'A2:C6' }],
        rows: [
          [cell('Region'), cell('Amount'), cell('Date')],
          [cell('East'), cell(100), cell(serialOf('2024-01-05'), { style: 1 })],
          [cell('East'), cell(300), cell(serialOf('2024-01-06'), { style: 1 })],
          [cell('West'), cell(200), cell(serialOf('2024-01-07'), { style: 1 })],
          null,
          [cell('N/A'), cell(50), cell(serialOf('2024-01-09'), { style: 1 })],
        ],
        sparseRows: [{ number: 5, cells: [] }],
      },
      { name: 'Notes', rows: [[cell('Meeting notes')], [cell('second line')]] },
    ],
    cellXfs: [0, 14],
    theme: true,
  }
  return buildWorkbookBytes(fixture)
}

/**
 * The orders workbook plus a formula column for E8: `D2` carries `=B2*2`
 * with cached `200`, `D6` a formula without a cached value, and `Notes` a
 * shared-formula slave cell next to an emitted empty row.
 */
export function formulaOrdersWorkbookBytes(): Uint8Array {
  const fixture: FixtureWorkbook = {
    sheets: [
      {
        name: 'Orders',
        freezeRows: 1,
        dimension: 'A1:D6',
        autoFilter: 'A1:C6',
        hyperlinks: [{ ref: 'C2', target: 'https://example.com/x' }],
        rows: [
          [cell('Region'), cell('Amount'), cell('Date'), cell('Double')],
          [cell('East'), cell(100), cell(serialOf('2024-01-05'), { style: 1 }), cell(200, { formula: 'B2*2' })],
          [cell('East'), cell(300), cell(serialOf('2024-01-06'), { style: 1 }), cell(600, { formula: 'B3*2' })],
          [cell('West'), cell(200), cell(serialOf('2024-01-07'), { style: 1 }), cell(400, { formula: 'B4*2' })],
          null,
          [
            cell('N/A'),
            cell(50),
            cell(serialOf('2024-01-09'), { style: 1 }),
            { value: '', type: 'str', formula: 'B6*2', style: 1, omitValue: true },
          ],
        ],
        sparseRows: [{ number: 5, cells: [] }],
      },
      {
        name: 'Notes',
        rows: [[cell('Meeting notes')], null, [cell('second line')]],
        sparseRows: [
          { number: 2, cells: [] },
          {
            number: 4,
            cells: [
              { value: '', type: 'str', formula: '', formulaAttrs: ' t="shared" si="0"', omitValue: true },
            ],
          },
        ],
      },
    ],
    cellXfs: [0, 14],
    theme: true,
  }
  return buildWorkbookBytes(fixture)
}

/** E4: two headers named `Name`. */
export function duplicateHeaderWorkbookBytes(): Uint8Array {
  return buildWorkbookBytes({
    sheets: [
      {
        name: 'D',
        rows: [
          [cell('Name'), cell('Value'), cell('Name'), cell('Extra')],
          [cell('a'), cell(1), cell('b'), cell('x')],
        ],
      },
    ],
  })
}

/** E5: sheets `A` and `B` share the `Paris` key; `Notes2` is the copyAll sheet. */
export function multiWorkbookBytes(): Uint8Array {
  return buildWorkbookBytes({
    sheets: [
      {
        name: 'A',
        rows: [
          [cell('City'), cell('V')],
          [cell('Paris'), cell(1)],
          [cell('Rome'), cell(2)],
        ],
      },
      {
        name: 'B',
        rows: [
          [cell('City'), cell('V')],
          [cell('Paris'), cell(3)],
          [cell('Oslo'), cell(4)],
        ],
      },
      { name: 'Notes2', rows: [[cell('note one')], [cell('note two')]] },
    ],
  })
}

/** Workbook whose sheet `A` carries the keys `a/b` and `a\b` (R5 collision). */
export function collisionWorkbookBytes(): Uint8Array {
  return buildWorkbookBytes({
    sheets: [
      {
        name: 'A',
        rows: [
          [cell('City'), cell('V')],
          [cell('a/b'), cell(1)],
          [cell('a\\b'), cell(2)],
          [cell('Paris'), cell(3)],
        ],
      },
    ],
  })
}

/** E9: one date column whose cells use different number-format styles. */
export function datesWorkbookBytes(): Uint8Array {
  const noon = serialOf('2024-03-01', 10.5 / 24)
  return buildWorkbookBytes({
    sheets: [
      {
        name: 'Data',
        rows: [
          [cell('D')],
          [cell(serialOf('2024-03-01'), { style: 1 })],
          [cell(noon, { style: 1 })],
          [cell(noon, { style: 0 })],
          [cell(noon, { style: 2 })],
          [cell(serialOf('2024-03-02'), { style: 3 })],
        ],
      },
    ],
    numFmts: [
      { id: 164, code: 'yyyy-mm-dd hh:mm:ss' },
      { id: 165, code: 'hh:mm:ss' },
      { id: 166, code: 'yyyy-mm-dd' },
    ],
    cellXfs: [0, 164, 165, 166],
  })
}

/** E9: a `date1904` workbook; serial 43890 renders as 2024-03-01. */
export function date1904WorkbookBytes(): Uint8Array {
  return buildWorkbookBytes({
    date1904: true,
    numFmts: [{ id: 164, code: 'yyyy-mm-dd hh:mm:ss' }],
    cellXfs: [0, 164],
    sheets: [
      {
        name: 'D',
        rows: [[cell('D')], [cell(43890, { style: 1 })]],
      },
    ],
  })
}

/** E14: a sparse sheet declaring only rows 1 and 500 002. */
export function sparseBigWorkbookBytes(): Uint8Array {
  return buildWorkbookBytes({
    sheets: [
      {
        name: 'Big',
        rows: [[cell('H')]],
        sparseRows: [{ number: 500_002, cells: [] }],
      },
    ],
  })
}

/** Cells covering the stored shapes: inline string, boolean, error, cached formula string. */
export function shapesWorkbookBytes(): Uint8Array {
  return buildWorkbookBytes({
    sheets: [
      {
        name: 'S',
        rows: [
          [
            cell('In A', { type: 'inlineStr' }),
            cell(true, { type: 'b' }),
            cell('#DIV/0!', { type: 'e' }),
            cell('cached', { type: 'str', formula: 'B1&"c"' }),
            cell(0, { type: 's' }),
            cell(1, { type: 's' }),
          ],
        ],
      },
    ],
    extraSharedStrings: [
      '<si><r><t>Hel</t></r><r><t>lo </t></r><rPh>(p)</rPh><t xml:space="preserve">World</t></si>',
      '<si><t>&#65;&#x42;C &amp; &lt;D&gt;</t></si>',
    ],
  })
}
