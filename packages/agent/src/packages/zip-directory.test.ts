import { describe, expect, it } from 'vitest'
import { strToU8 } from 'fflate'

import { buildIpk } from './testing.js'
import { assertValidatedExtraction, captureInflater, readZipDirectory, type InflaterEntryInfo, type ZipDirectoryEntry } from './zip-directory.js'
import { PackageError } from './errors.js'

/**
 * The structural half of specs/packages R1/R2 (card R10.1): the end record
 * and central directory are read without inflating anything, directory
 * entries are skipped, and every structural defect refuses as `ARCHIVE`.
 */

function namesOf(bytes: Uint8Array): string[] {
  return readZipDirectory(bytes).map((entry) => entry.name)
}

/** Overwrites a field of the end-of-central-directory record (no comment). */
function patchEocd(bytes: Uint8Array, offset: number, value: number, width: 16 | 32): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const end = bytes.byteLength - 22
  if (width === 16) view.setUint16(end + offset, value, true)
  else view.setUint32(end + offset, value, true)
}

describe('readZipDirectory', () => {
  it('reads store and deflate entries with their sizes and offsets', () => {
    const store = buildIpk({ 'plugin.json': '{}', 'mcp/writer.mjs': 'export const x = 1\n' }, { level: 0 })
    const storeEntries = readZipDirectory(store)
    expect(storeEntries.map((entry) => entry.name)).toEqual(['plugin.json', 'mcp/writer.mjs'])
    expect(storeEntries.map((entry) => entry.method)).toEqual([0, 0])
    expect(storeEntries.find((entry) => entry.name === 'plugin.json')?.size).toBe(2)
    const skill = '---\nname: A\ndescription: B.\n---\n' + 'Body.\n'.repeat(50)
    const deflate = buildIpk({ 'skills/a/SKILL.md': skill }, { level: 6 })
    const deflateEntries = readZipDirectory(deflate)
    expect(deflateEntries.map((entry) => entry.method)).toEqual([8])
    expect(deflateEntries[0]?.size).toBe(skill.length)
    expect(deflateEntries[0]?.compressedSize).toBeLessThan(skill.length)
    expect(deflateEntries[0]?.localOffset).toBe(0)
  })

  it('does not count or return directory entries', () => {
    const bytes = buildIpk({ 'a.txt': 'x', 'empty-dir/': '' })
    expect(namesOf(bytes)).toEqual(['a.txt'])
  })

  it('refuses bytes without an end record as ARCHIVE', () => {
    const bytes = new TextEncoder().encode('hello, world')
    expect(() => readZipDirectory(bytes)).toThrow(PackageError)
    try {
      readZipDirectory(bytes)
      expect.unreachable()
    } catch (error) {
      expect((error as PackageError).code).toBe('PACKAGE_INVALID')
      expect((error as PackageError).reason).toBe('ARCHIVE')
    }
  })

  it('refuses the ZIP64 markers in the end record as ARCHIVE', () => {
    const bytes = buildIpk({ 'a.txt': 'x' })
    patchEocd(bytes, 10, 0xffff, 16) // entry count marker
    expect(() => readZipDirectory(bytes)).toThrow(/zip64/)
    const other = buildIpk({ 'a.txt': 'x' })
    patchEocd(other, 16, 0xffffffff, 32) // directory offset marker
    expect(() => readZipDirectory(other)).toThrow(/zip64/)
  })

  it('refuses a directory offset that reaches past the bytes', () => {
    const bytes = buildIpk({ 'a.txt': 'x' })
    patchEocd(bytes, 16, 0x7fffff00, 32)
    expect(() => readZipDirectory(bytes)).toThrow(/past the end/)
  })

  it('refuses a central directory that does not match the recorded length', () => {
    const bytes = buildIpk({ 'a.txt': 'x' })
    patchEocd(bytes, 12, 4, 32) // recorded size too small: no signature there
    expect(() => readZipDirectory(bytes)).toThrow(PackageError)
  })
})

/**
 * R2's byte binding (〔2026-12-30 补 · 安全审查〕): a name-set match is not
 * enough — every extracted entry's actual byte length and the inflater's
 * per-entry metadata (uncompressed size, compressed size, compression method,
 * external attributes) must equal the validated central directory's, or the
 * extraction is refused as `ARCHIVE`.
 */
describe('assertValidatedExtraction 与校验过的目录绑定字节（〔2026-12-30 补 · 安全审查〕）', () => {
  function validatedOf(files: Record<string, string>): Map<string, ZipDirectoryEntry> {
    return new Map(readZipDirectory(buildIpk(files, { level: 0 })).map((entry) => [entry.name, entry]))
  }

  function infoOf(entry: ZipDirectoryEntry): InflaterEntryInfo {
    return {
      name: entry.name,
      size: entry.compressedSize,
      originalSize: entry.size,
      compression: entry.method,
      attrs: entry.externalAttributes,
    }
  }

  function expectArchive(run: () => void): void {
    try {
      run()
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(PackageError)
      const refusal = error as PackageError
      expect(refusal.code).toBe('PACKAGE_INVALID')
      expect(refusal.reason).toBe('ARCHIVE')
    }
  }

  it('binds every extracted entry to the validated byte length', () => {
    const validated = validatedOf({ 'a.txt': 'one', 'b.txt': 'two' })
    const wanted = (): boolean => true
    assertValidatedExtraction({ 'a.txt': strToU8('one'), 'b.txt': strToU8('two') }, validated, wanted)
    expectArchive(() => assertValidatedExtraction({ 'a.txt': strToU8('one!'), 'b.txt': strToU8('two') }, validated, wanted))
  })

  it('compares the inflater-reported metadata entry by entry', () => {
    const validated = validatedOf({ 'a.txt': 'one' })
    const entry = validated.get('a.txt')
    if (entry === undefined) throw new Error('fixture lost a.txt')
    const wanted = (): boolean => true
    const infos = new Map([[entry.name, infoOf(entry)]])
    assertValidatedExtraction({ 'a.txt': strToU8('one') }, validated, wanted, infos)
    for (const patch of [
      { originalSize: entry.size + 1 },
      { size: entry.compressedSize + 1 },
      { compression: entry.method === 0 ? 8 : 0 },
      { attrs: entry.externalAttributes + 1 },
    ]) {
      const divergent = new Map([[entry.name, { ...infoOf(entry), ...patch }]])
      expectArchive(() => assertValidatedExtraction({ 'a.txt': strToU8('one') }, validated, wanted, divergent))
    }
  })

  it('captureInflater refuses a divergent wanted entry before it inflates', () => {
    const validated = validatedOf({ 'a.txt': 'one', 'b.txt': 'two' })
    const entry = validated.get('a.txt')
    if (entry === undefined) throw new Error('fixture lost a.txt')
    const bound = captureInflater(validated, (name) => name === 'a.txt')
    // The matching report passes and is captured.
    expect(bound.filter(infoOf(entry))).toBe(true)
    expect(bound.infos.get('a.txt')?.originalSize).toBe(3)
    // A not-wanted name is captured but not judged here (the name-set check owns it).
    expect(bound.filter({ name: 'b.txt', size: 3, originalSize: 4, compression: 0, attrs: 0 })).toBe(false)
    expect(bound.infos.get('b.txt')?.originalSize).toBe(4)
    // The same divergence on a wanted name is refused before inflation.
    expectArchive(() => bound.filter({ name: 'a.txt', size: 5, originalSize: 5, compression: 0, attrs: 0 }))
  })
})
