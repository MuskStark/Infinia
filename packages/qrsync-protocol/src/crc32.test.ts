import { crc32 } from 'node:zlib'
import { describe, expect, it } from 'vitest'

import { crc32Hex } from './crc32.js'

/**
 * CRC32 (specs/qrsync 线协议 数据帧): reflected 0xEDB88320 — the value
 * `java.util.zip.CRC32` and node's `zlib.crc32` agree on — as 8 lowercase hex.
 */

describe('crc32', () => {
  it('matches node:zlib and java.util.zip.CRC32 reference values', () => {
    const bytes = (text: string) => new TextEncoder().encode(text)
    expect(crc32Hex(bytes(''))).toBe('00000000')
    expect(crc32Hex(bytes('123456789'))).toBe('cbf43926')
    expect(crc32Hex(bytes('The quick brown fox jumps over the lazy dog'))).toBe('414fa339')
    expect(crc32Hex(new Uint8Array(32).fill(0xff))).toBe(crc32(new Uint8Array(32).fill(0xff)).toString(16))
    expect(crc32Hex(new Uint8Array([1, 2, 3, 4, 5]))).toBe(crc32(new Uint8Array([1, 2, 3, 4, 5])).toString(16))
  })

  it('pads to exactly 8 lowercase hex characters', () => {
    expect(crc32Hex(new TextEncoder().encode('x'))).toMatch(/^[0-9a-f]{8}$/)
    expect(crc32Hex(new TextEncoder().encode('x')).length).toBe(8)
  })
})
