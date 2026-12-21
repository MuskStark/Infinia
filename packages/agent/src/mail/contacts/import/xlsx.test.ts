import { describe, expect, it } from 'vitest'

import { buildWorkbookBytes } from '../../../excel/testing/fixture-workbook.js'
import { ignoredSheetsError, parseXlsxGrid } from './xlsx.js'

/**
 * R10 workbook reading and digest §10.28: only the FIRST worksheet is read,
 * cells render as display text (numbers through their number format), the
 * header is the first row mapping at least one logical column, blank rows
 * are skipped and rows keep their spreadsheet numbers, and the extra sheets
 * produce the single informational row-0 note. A package the excel engine
 * cannot open raises the READ_FAILED abort.
 */

describe('parseXlsxGrid (R10, digest §10.28)', () => {
  it('reads the first sheet as a display-text grid with spreadsheet row numbers', () => {
    const bytes = buildWorkbookBytes({
      sheets: [
        {
          name: 'Contacts',
          rows: [
            [{ value: '邮箱' }, { value: '姓名' }, { value: '标签' }],
            [{ value: 'alice@x.com' }, { value: 'Alice' }, { value: 'Marketing|VIP' }],
            null,
            [{ value: 'bob@x.com' }, { value: 42 }, { value: 'Sales' }],
          ],
        },
      ],
    })
    expect(parseXlsxGrid(bytes, 'contacts.xlsx')).toEqual({
      ignoredSheetNames: [],
      rows: [
        { row: 1, cells: ['邮箱', '姓名', '标签'] },
        { row: 2, cells: ['alice@x.com', 'Alice', 'Marketing|VIP'] },
        { row: 4, cells: ['bob@x.com', '42', 'Sales'] },
      ],
    })
  })

  it('reports the ignored sheets and returns the whole first-sheet grid (spreadsheet numbers)', () => {
    const bytes = buildWorkbookBytes({
      sheets: [
        {
          name: 'Sheet1',
          rows: [
            [{ value: 'Exported by Mail Center' }],
            [{ value: 'email' }, { value: 'name' }],
            [{ value: 'carol@x.com' }, { value: 'Carol' }],
          ],
        },
        { name: 'Pivot', rows: [[{ value: 'unused' }]] },
        { name: 'Notes', rows: [[{ value: 'unused' }]] },
      ],
    })
    const result = parseXlsxGrid(bytes, 'export.xlsx')
    expect(result.ignoredSheetNames).toEqual(['Pivot', 'Notes'])
    expect(ignoredSheetsError(result.ignoredSheetNames)).toEqual({
      row: 0,
      message: 'Import used the first sheet; ignored: Pivot, Notes',
    })
    expect(result.rows).toEqual([
      { row: 1, cells: ['Exported by Mail Center'] },
      { row: 2, cells: ['email', 'name'] },
      { row: 3, cells: ['carol@x.com', 'Carol'] },
    ])
  })

  it('raises READ_FAILED for bytes the excel engine cannot open', () => {
    expect(() => parseXlsxGrid(new TextEncoder().encode('not a zip'), 'broken.xlsx')).toThrowError(
      'Could not read Excel file: broken.xlsx',
    )
  })
})
