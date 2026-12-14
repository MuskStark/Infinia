import { describe, expect, it } from 'vitest'

import { strToU8, zipSync } from 'fflate'

import { unzipWorkbook, UNZIP_LIMITS } from './zip.js'
import { decodeXml } from './xml.js'

const WORKBOOK = { 'xl/workbook.xml': strToU8('<workbook/>') }

describe('unzip limits (specs/excel R2〔2026-12-13 补 · 代码审查〕)', () => {
  it('an honest workbook opens under the default limits', () => {
    const parts = unzipWorkbook(zipSync({ ...WORKBOOK, 'xl/worksheets/sheet1.xml': strToU8('<worksheet/>') }))
    expect(Object.keys(parts).sort()).toEqual(['xl/workbook.xml', 'xl/worksheets/sheet1.xml'])
  })

  it('too many entries is NOT_A_WORKBOOK (entry-count cap)', () => {
    const files: Record<string, Uint8Array> = { ...WORKBOOK }
    for (let index = 0; index < UNZIP_LIMITS.maxEntries; index += 1) files[`e${String(index)}`] = new Uint8Array(1)
    expect(() => unzipWorkbook(zipSync(files))).toThrowError(
      expect.objectContaining({ code: 'NOT_A_WORKBOOK', message: expect.stringContaining('too many entries') }),
    )
  })

  it('a zip bomb is NOT_A_WORKBOOK before the inflated bytes pile up (total-size cap)', () => {
    // 64 MiB of zeros deflate to a few kilobytes; the injected cap sits far below.
    const bomb = zipSync({ ...WORKBOOK, 'xl/worksheets/sheet1.xml': new Uint8Array(64 * 1024 * 1024) })
    expect(bomb.byteLength).toBeLessThan(1024 * 1024)
    expect(() =>
      unzipWorkbook(bomb, { maxEntries: UNZIP_LIMITS.maxEntries, maxTotalBytes: 1024 * 1024 }),
    ).toThrowError(expect.objectContaining({ code: 'NOT_A_WORKBOOK', message: expect.stringContaining('expands beyond') }))
  })

  it('a forged central directory that understates a size is still stopped by the actual output', () => {
    const bomb = zipSync({ ...WORKBOOK, 'xl/worksheets/sheet1.xml': new Uint8Array(32 * 1024 * 1024) })
    // Zero the declared sizes of the central-directory record of the big entry.
    const view = new DataView(bomb.buffer, bomb.byteOffset, bomb.byteLength)
    let record = -1
    for (let offset = 0; offset + 46 <= bomb.byteLength; offset += 1) {
      if (view.getUint32(offset, true) === 0x0201_4b50) record = offset
    }
    expect(record).toBeGreaterThan(-1)
    view.setUint32(record + 20, 0, true) // compressed size
    view.setUint32(record + 24, 0, true) // uncompressed size
    expect(() =>
      unzipWorkbook(bomb, { maxEntries: UNZIP_LIMITS.maxEntries, maxTotalBytes: 1024 * 1024 }),
    ).toThrowError(
      expect.objectContaining({ code: 'NOT_A_WORKBOOK', message: expect.stringContaining('expands beyond') }),
    )
  })
})

describe('numeric character references (R26 text scan)', () => {
  it('a decimal reference accepts digits only', () => {
    expect(decodeXml('&#41;&#x41;')).toBe(')A')
    expect(decodeXml('&#4A;')).toBe('&#4A;')
  })
})
