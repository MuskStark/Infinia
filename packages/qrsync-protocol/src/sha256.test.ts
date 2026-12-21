import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import { sha256Hex } from './sha256.js'

/**
 * The byte-input SHA-256 (specs/qrsync 依赖): pinned to the FIPS 180-4 test
 * vectors and cross-checked against `node:crypto` (tests run in Node; the
 * package source itself stays free of built-ins).
 */

describe('sha256Hex (FIPS 180-4)', () => {
  it('reproduces the published vectors', () => {
    const utf8 = (text: string) => new TextEncoder().encode(text)
    expect(sha256Hex(utf8(''))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(sha256Hex(utf8('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(sha256Hex(utf8('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    )
    expect(
      sha256Hex(
        utf8(
          'abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu',
        ),
      ),
    ).toBe('cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1')
  })

  it('agrees with node:crypto over binary and multi-block inputs', () => {
    const inputs = [new Uint8Array([0, 255, 7, 128, 3]), new Uint8Array(64).fill(0xab), new Uint8Array(1000).fill(0x61)]
    for (const input of inputs) {
      const expected = createHash('sha256').update(input).digest('hex')
      expect(sha256Hex(input)).toBe(expected)
    }
  })

  it('hashes the exact 55/56/64/65-byte padding boundaries like node:crypto', () => {
    for (const length of [54, 55, 56, 63, 64, 65, 119, 120]) {
      const input = new Uint8Array(length).map((_, index) => (index * 31 + 7) % 256)
      expect(sha256Hex(input)).toBe(createHash('sha256').update(input).digest('hex'))
    }
  })
})
