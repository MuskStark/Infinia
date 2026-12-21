import { describe, expect, it } from 'vitest'

import { BASE91_ALPHABET, base91Decode, base91Encode, byteLengthOf } from './base91.js'

/**
 * base91 (specs/qrsync 线协议 base91): round-trips at every length class,
 * exact canonical lengths, the alphabet's exclusions, and the hostile
 * ≥ 2^32 digit combos that must still decode deterministically.
 */

function sequence(length: number): Uint8Array {
  const bytes = new Uint8Array(length)
  for (let i = 0; i < length; i += 1) bytes[i] = (i * 37 + 11) % 256
  return bytes
}

describe('base91', () => {
  it('has exactly 91 unique characters excluding | " \\ and space', () => {
    expect(BASE91_ALPHABET.length).toBe(91)
    expect(new Set(BASE91_ALPHABET).size).toBe(91)
    for (const excluded of ['|', '"', '\\', ' ']) expect(BASE91_ALPHABET.includes(excluded)).toBe(false)
  })

  it('round-trips every remainder class 0..257', () => {
    for (let length = 0; length <= 257; length += 1) {
      const bytes = sequence(length)
      const text = base91Encode(bytes)
      const tailChars = [0, 2, 3, 4][length % 4] ?? 0
      const expectedLength = Math.floor(length / 4) * 5 + tailChars
      expect(text.length).toBe(expectedLength)
      expect(byteLengthOf(text.length)).toBe(length)
      const decoded = base91Decode(text)
      expect(decoded).not.toBeNull()
      expect(Array.from(decoded ?? [])).toEqual(Array.from(bytes))
    }
  })

  it('round-trips extreme byte patterns', () => {
    const extremes = new Uint8Array([0xff, 0xff, 0xff, 0xff, 0x00, 0x80, 0x7f, 0x01])
    const decoded = base91Decode(base91Encode(extremes))
    expect(Array.from(decoded ?? [])).toEqual(Array.from(extremes))
    expect(base91Encode(new Uint8Array(0))).toBe('')
    expect(base91Decode('')).toEqual(new Uint8Array(0))
  })

  it('rejects non-canonical char counts with byteLengthOf −1 and null decodes', () => {
    expect(byteLengthOf(1)).toBe(-1)
    expect(byteLengthOf(6)).toBe(-1)
    expect(byteLengthOf(11)).toBe(-1)
    expect(byteLengthOf(0)).toBe(0)
    expect(byteLengthOf(5)).toBe(4)
    expect(byteLengthOf(2)).toBe(1)
    expect(byteLengthOf(3)).toBe(2)
    expect(byteLengthOf(4)).toBe(3)
    expect(base91Decode('0')).toBeNull()
    expect(base91Decode('000000')).toBeNull()
  })

  it('rejects unknown characters and non-strings', () => {
    expect(base91Decode('00|00')).toBeNull()
    expect(base91Decode('00 00')).toBeNull()
    expect(base91Decode('00"00')).toBeNull()
    expect(base91Decode('00\\00')).toBeNull()
    // Probing the runtime guard with a non-string (cast, not a suppression).
    expect(base91Decode(null as unknown as string)).toBeNull()
  })

  it('decodes hostile digit combos at or above 2^32 deterministically', () => {
    // Five max digits = 91^5 − 1, well above 2^32; the high byte wraps
    // exactly like Java's long semantics and the CRC catches the bad data.
    const hostile = '~~~~~'
    const decoded = base91Decode(hostile)
    expect(decoded).not.toBeNull()
    expect(decoded?.length).toBe(4)
    expect(base91Decode(hostile)).toEqual(decoded)
    // The value 91^5 − 1 = 6240321450: low three bytes 0xAA, high byte floor(v/2^24) & 0xFF.
    const value = 91 ** 5 - 1
    const bytes = decoded ?? []
    expect(bytes[0]).toBe(value % 256)
    expect(bytes[1]).toBe(Math.floor(value / 256) % 256)
    expect(bytes[2]).toBe(Math.floor(value / 65536) % 256)
    expect(bytes[3]).toBe(Math.floor(value / 16777216) % 256)
  })
})
