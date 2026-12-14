import { describe, expect, it } from 'vitest'

import { crc32, packZip, unpackZip, ZIP_MAGIC } from './zip.js'

/**
 * Store-method ZIP codec tests (specs/settings R41 archive format): a
 * round-trip over nested and unicode names, the published CRC-32 vector, and
 * the reader's rejections (truncation, foreign method).
 */

describe('crc32', () => {
  it('matches the published check vector for "123456789"', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
  })

  it('hashes empty input to the zero residual', () => {
    expect(crc32(new Uint8Array(0))).toBe(0)
  })
})

describe('packZip / unpackZip round-trip', () => {
  it('restores entries byte-exact, including nested and unicode paths', () => {
    const entries = [
      { path: 'infinia.sqlite', bytes: new TextEncoder().encode('sqlite-bytes') },
      { path: 'logs/infinia.jsonl', bytes: new TextEncoder().encode('{"ts":"2026-12-13T00:00:00.000Z","level":"info","scope":"x","message":"你好 \\n 世界"}') },
      { path: 'uploads/图片 u_1', bytes: new Uint8Array([0, 1, 2, 0, 255]) },
    ]
    const archive = packZip(entries)
    // The archive starts with the ZIP magic ("PK").
    expect(String.fromCharCode(archive[0]!, archive[1]!)).toBe(ZIP_MAGIC)
    const restored = unpackZip(archive)
    expect(restored.map((entry) => entry.path)).toEqual(entries.map((entry) => entry.path))
    for (let index = 0; index < entries.length; index += 1) {
      expect(Buffer.from(restored[index]!.bytes).equals(Buffer.from(entries[index]!.bytes))).toBe(true)
    }
  })

  it('keeps the archive deterministic for identical input', () => {
    const entries = [{ path: 'a/b.txt', bytes: new TextEncoder().encode('x') }]
    expect(Buffer.from(packZip(entries)).equals(Buffer.from(packZip(entries)))).toBe(true)
  })

  it('unpacks an empty entry list into an empty list', () => {
    expect(unpackZip(packZip([]))).toEqual([])
  })

  it('rejects truncated archives (no end-of-central-directory)', () => {
    const archive = packZip([{ path: 'x', bytes: new Uint8Array([1, 2, 3]) }])
    expect(() => unpackZip(archive.slice(0, archive.byteLength - 10))).toThrowError(/ZIP/)
  })

  it('rejects non-archive input', () => {
    expect(() => unpackZip(new TextEncoder().encode('definitely not a zip'))).toThrowError(/ZIP/)
  })

  it('rejects a flipped content byte via the CRC check', () => {
    const archive = packZip([{ path: 'x', bytes: new TextEncoder().encode('aaaa') }])
    const corrupt = new Uint8Array(archive)
    const dataOffset = 30 + 1 // local header + name
    corrupt[dataOffset] = 0x62 // 'b'
    expect(() => unpackZip(corrupt)).toThrowError(/crc/)
  })
})
