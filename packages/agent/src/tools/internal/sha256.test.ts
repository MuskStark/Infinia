import { describe, expect, it } from 'vitest'

import { sha256Of } from './sha256.js'

/**
 * Known vectors of the core's synchronous SHA-256 (card C9, builtin.md
 * 〔2026-12-04 补〕): the reference values were produced with node:crypto and
 * hardcoded, so the no-`node:crypto` implementation is pinned to the real
 * algorithm. UTF-8 is the encoding (the ports decode file content as UTF-8).
 */
describe('sha256Of', () => {
  it.each([
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    ['The quick brown fox jumps over the lazy dog', 'd7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592'],
    ['a'.repeat(1000), '41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3'],
    ['héllo 中文 🎉', '39822a3d591b000b91f24e707ce3f15d940d006e5f675ff4689748c5a27c53ac'],
    ['const a = 2;\nconst b = 2;\n', 'e2b8a863185ff4d4340cf289960f71467a4f30d0d468d13cbf62561fde974edd'],
  ])('hashes %j to the known vector', (text, digest) => {
    expect(sha256Of(text)).toBe(digest)
  })
})
