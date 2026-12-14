import { describe, expect, it } from 'vitest'

import { DEFAULT_TRIM_LIMIT_BYTES, TRIM_LIMIT_BYTES, trimText } from './trim.js'

describe('trimText', () => {
  it('E8: 60000 ASCII bytes keeps head and tail around the marker (default 50000)', () => {
    const text = 'a'.repeat(60_000)
    const trimmed = trimText(text)
    const head = 'a'.repeat(25_000)
    const tail = 'a'.repeat(12_500)
    expect(trimmed).toBe(`${head}\n[truncated: 22500 bytes omitted]\n${tail}`)
  })

  it('E9: exactly the default 50000 bytes is returned as-is', () => {
    const text = 'x'.repeat(DEFAULT_TRIM_LIMIT_BYTES)
    expect(trimText(text)).toBe(text)
  })

  it('E9: 50001 bytes omits exactly the bytes beyond head+tail', () => {
    const text = 'x'.repeat(50_001)
    expect(trimText(text)).toBe(
      `${'x'.repeat(25_000)}\n[truncated: 12501 bytes omitted]\n${'x'.repeat(12_500)}`,
    )
  })

  it('E8b: an explicit 32768 threshold reproduces the pre-configuration rule', () => {
    const text = 'a'.repeat(40_000)
    expect(trimText(text, TRIM_LIMIT_BYTES)).toBe(
      `${'a'.repeat(16_384)}\n[truncated: 15424 bytes omitted]\n${'a'.repeat(8_192)}`,
    )
    // E9 at the explicit threshold: 32_769 − 24_576 = 8193 (the E9 erratum value).
    expect(trimText('x'.repeat(32_769), TRIM_LIMIT_BYTES)).toBe(
      `${'x'.repeat(16_384)}\n[truncated: 8193 bytes omitted]\n${'x'.repeat(8_192)}`,
    )
    expect(trimText('x'.repeat(TRIM_LIMIT_BYTES), TRIM_LIMIT_BYTES)).toHaveLength(TRIM_LIMIT_BYTES)
  })

  it('cuts the head down to a code-point boundary (no split multibyte sequence)', () => {
    // 32769 bytes of 3-byte characters: byte 16384 lands mid-character.
    const text = 'あ'.repeat(10_923) // 32769 bytes
    const trimmed = trimText(text, TRIM_LIMIT_BYTES)
    expect(trimmed.slice(0, 5_462)).toBe(`${'あ'.repeat(5_461)}\n`) // 5461 × 3 = 16383 bytes
    expect(trimmed.slice(-2_731)).toBe(`\n${'あ'.repeat(2_730)}`) // 2730 × 3 = 8190 bytes
    expect(trimmed).not.toContain('\uFFFD')
    expect(trimmed).toContain('[truncated: 8193 bytes omitted]') // R12 formula (E9 erratum)
  })

  it('never splits a surrogate pair at either boundary', () => {
    const text = 'a'.repeat(16_383) + '\u{20000}'.repeat(6_000) + 'b'.repeat(20_000)
    const trimmed = trimText(text, TRIM_LIMIT_BYTES)
    expect(trimmed.slice(0, 16_384)).toBe(`${'a'.repeat(16_383)}\n`)
    expect(trimmed.slice(-8_193)).toBe(`\n${'b'.repeat(8_192)}`)
    expect(trimmed).not.toContain('\uFFFD')
    expect(trimmed).toContain('[truncated: 35807 bytes omitted]')
  })

  it('leaves short text alone', () => {
    expect(trimText('你好，世界')).toBe('你好，世界')
  })
})
