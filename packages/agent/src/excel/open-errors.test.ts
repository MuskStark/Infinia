import { describe, expect, it } from 'vitest'

import { strToU8, zipSync } from 'fflate'

import { FakeBytesFs } from './testing/fake-fs.js'
import { ordersWorkbookBytes } from './testing/samples.js'
import { ExcelError, planSplit } from './index.js'

const ROOT = '/tmp/excel'

async function errorCodeOf(source: string, seed?: (fs: FakeBytesFs) => void): Promise<string> {
  const fs = new FakeBytesFs()
  seed?.(fs)
  try {
    await planSplit(fs, ROOT, { source, by: { mode: 'sheet' } })
  } catch (error) {
    if (error instanceof ExcelError) return error.code
    throw error
  }
  return 'ok'
}

describe('source file problems (E13, R2)', () => {
  it('rejects a non-xlsx extension before checking existence', async () => {
    expect(
      await errorCodeOf('data.xls', (fs) => fs.seedBytes(ROOT, 'data.xls', new Uint8Array([1, 2]))),
    ).toBe('UNSUPPORTED_FILE')
    // The extension check runs before existence: nothing seeded.
    expect(await errorCodeOf('data.xls')).toBe('UNSUPPORTED_FILE')
  })

  it('rejects a missing file with NOT_FOUND', async () => {
    expect(await errorCodeOf('missing.xlsx')).toBe('NOT_FOUND')
  })

  it('rejects an out-of-root path with PATH_OUTSIDE_ROOT', async () => {
    expect(await errorCodeOf('../outside/book.xlsx')).toBe('PATH_OUTSIDE_ROOT')
  })

  it('rejects a text file named .xlsx with NOT_A_WORKBOOK', async () => {
    expect(
      await errorCodeOf('fake.xlsx', (fs) => fs.seedBytes(ROOT, 'fake.xlsx', strToU8('not a zip'))),
    ).toBe('NOT_A_WORKBOOK')
  })

  it('rejects a zip without xl/workbook.xml with NOT_A_WORKBOOK', async () => {
    expect(
      await errorCodeOf('fake.xlsx', (fs) =>
        fs.seedBytes(ROOT, 'fake.xlsx', zipSync({ 'other.txt': strToU8('x') })),
      ),
    ).toBe('NOT_A_WORKBOOK')
  })

  it('rejects a 300 MiB source with FILE_TOO_LARGE before reading', async () => {
    const fs = new FakeBytesFs()
    fs.seedBytes(ROOT, 'big.xlsx', ordersWorkbookBytes())
    fs.seedStatSize(ROOT, 'big.xlsx', 300 * 1024 * 1024)
    try {
      await planSplit(fs, ROOT, { source: 'big.xlsx', by: { mode: 'sheet' } })
      expect.unreachable('expected FILE_TOO_LARGE')
    } catch (error) {
      expect((error as ExcelError).code).toBe('FILE_TOO_LARGE')
    }
    expect(fs.calls.includes('readBytes')).toBe(false)
  })

  it('opens a real workbook without error', async () => {
    const fs = new FakeBytesFs()
    fs.seedBytes(ROOT, 'book.xlsx', ordersWorkbookBytes())
    const plan = await planSplit(fs, ROOT, { source: 'book.xlsx', by: { mode: 'sheet' } })
    expect(plan.files.map((file) => file.name)).toEqual(['Notes.xlsx', 'Orders.xlsx'])
  })
})
