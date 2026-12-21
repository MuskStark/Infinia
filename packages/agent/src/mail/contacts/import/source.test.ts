import { describe, expect, it } from 'vitest'

import { buildWorkbookBytes } from '../../../excel/testing/fixture-workbook.js'
import { readImportSource, FILE_EMPTY_MESSAGE } from './source.js'
import { ImportFileError } from './types.js'

/**
 * R10 source selection: `.csv`/`.txt` → text, `.xlsx` → workbook, unknown
 * extensions sniff the `PK` magic bytes, and an entirely empty source
 * answers the row-0 "File is empty" note instead of a missing-column abort.
 */

function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

describe('readImportSource (R10)', () => {
  it('maps a CSV through the aliases with data rows from 2', () => {
    const result = readImportSource('contacts.csv', bytesOf('E-mail,Name,Tags\na@x.com,Alice,VIP\n'))
    expect(result.fileErrors).toEqual([])
    expect(result.rows).toEqual([
      { row: 2, email: 'a@x.com', nickname: 'Alice', notes: '', tags: 'VIP' },
    ])
  })

  it('routes .txt through the text parser', () => {
    const result = readImportSource('notes.txt', bytesOf('email,name\nb@x.com,Bob\n'))
    expect(result.rows).toEqual([{ row: 2, email: 'b@x.com', nickname: 'Bob', notes: '', tags: '' }])
  })

  it('sniffs PK bytes for an unknown extension and reads the workbook', () => {
    const csv = 'email,name\nzip@x.com,Zip\n'
    // A stored zip starting with `PK` that is not a workbook → READ_FAILED proves the xlsx path ran.
    try {
      readImportSource('contacts.data', bytesOf(`PK\u0003\u0004${csv}`))
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(ImportFileError)
      expect((error as ImportFileError).code).toBe('READ_FAILED')
    }
  })

  it('falls back to text without the PK magic on an unknown extension', () => {
    const result = readImportSource('contacts.data', bytesOf('email\nc@x.com\n'))
    expect(result.rows).toEqual([{ row: 2, email: 'c@x.com', nickname: '', notes: '', tags: '' }])
  })

  it('raises EMAIL_COLUMN_MISSING for a text header without an email column', () => {
    try {
      readImportSource('contacts.csv', bytesOf('name,notes\nAlice,hi\n'))
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(ImportFileError)
      expect((error as ImportFileError).code).toBe('EMAIL_COLUMN_MISSING')
    }
  })

  it('answers the File-is-empty note for empty bytes instead of the missing-column abort', () => {
    const result = readImportSource('contacts.csv', new Uint8Array())
    expect(result.rows).toEqual([])
    expect(result.fileErrors).toEqual([{ row: 0, message: FILE_EMPTY_MESSAGE }])
  })

  it('uses the first workbook row mapping a logical column as the header (digest §8)', () => {
    const bytes = buildWorkbookBytes({
      sheets: [
        {
          name: 'Sheet1',
          rows: [
            [{ value: 'Exported by Mail Center' }],
            [{ value: 'E-mail' }, { value: 'Name' }, { value: 'Tags' }],
            [{ value: 'dave@x.com' }, { value: 'Dave' }, { value: 'VIP' }],
          ],
        },
      ],
    })
    const result = readImportSource('export.xlsx', bytes)
    expect(result.fileErrors).toEqual([])
    expect(result.rows).toEqual([{ row: 3, email: 'dave@x.com', nickname: 'Dave', notes: '', tags: 'VIP' }])
  })
})
