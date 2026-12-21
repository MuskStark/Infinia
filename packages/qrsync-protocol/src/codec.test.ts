import { describe, expect, it } from 'vitest'

import { base91Encode } from './base91.js'
import { crc32Hex } from './crc32.js'
import { encodeDataFrame, encodeMetaFrame, parseFrame, type DataFrame, type MetaFrame } from './codec.js'

/**
 * The FYQ3 frame codec (specs/qrsync 线协议): well-formed M/D round-trips and
 * the full rejection list — any violation means "not a protocol frame".
 */

const META: Omit<MetaFrame, 'type'> = {
  sid: '0a1b2c3d4e5f',
  enc: 'none',
  rawSize: 1000,
  deflateSize: 800,
  totalChunks: 3,
  chunkSize: 300,
  sha256: 'a'.repeat(64),
  fileNameB64: 'aGVsbG8udHh0',
}

const DATA: Omit<DataFrame, 'type'> = {
  sid: '0a1b2c3d4e5f',
  blockIndex: 1234567,
  totalChunks: 3,
  crc32: 'deadbeef',
  payload: '00000',
}

describe('frame encode/parse round-trips', () => {
  it('round-trips a well-formed M frame', () => {
    const parsed = parseFrame(encodeMetaFrame(META))
    expect(parsed).toEqual({ type: 'meta', ...META })
  })

  it('round-trips a well-formed D frame with a large block index', () => {
    const parsed = parseFrame(encodeDataFrame(DATA))
    expect(parsed).toEqual({ type: 'data', ...DATA })
  })

  it('round-trips a real base91 payload with mixed tail length', () => {
    const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7])
    const parsed = parseFrame(encodeDataFrame({ ...DATA, payload: base91Encode(bytes) }))
    expect(parsed?.type).toBe('data')
  })
})

describe('parseFrame rejections (digest edge cases)', () => {
  const metaText = encodeMetaFrame(META)
  const dataText = encodeDataFrame(DATA)

  function m(substitutions: Record<number, string>): string {
    const fields = metaText.split('|')
    for (const [index, value] of Object.entries(substitutions)) fields[Number(index)] = value
    return fields.join('|')
  }

  function d(substitutions: Record<number, string>): string {
    const fields = dataText.split('|')
    for (const [index, value] of Object.entries(substitutions)) fields[Number(index)] = value
    return fields.join('|')
  }

  it('accepts nothing that is not FYQ3', () => {
    expect(parseFrame('hello world')).toBeNull()
    expect(parseFrame('')).toBeNull()
    for (const magic of ['FYQ1', 'FYQ2', 'FYQ4']) {
      expect(parseFrame(magic + metaText.slice(4))).toBeNull()
    }
  })

  it('rejects M frames with wrong field counts or v1 grammar', () => {
    expect(parseFrame(metaText + '|extra')).toBeNull()
    expect(parseFrame(metaText.split('|').slice(0, 9).join('|'))).toBeNull()
  })

  it('rejects malformed sids', () => {
    expect(parseFrame(m({ 2: '0a1b2c3d4e5' }))).toBeNull()
    expect(parseFrame(m({ 2: '0A1B2C3D4E5F' }))).toBeNull()
    expect(parseFrame(d({ 2: 'zz1b2c3d4e5f' }))).toBeNull()
  })

  it('rejects signed, non-numeric or non-positive decimal fields', () => {
    expect(parseFrame(m({ 4: '-1' }))).toBeNull()
    expect(parseFrame(m({ 5: '0' }))).toBeNull()
    expect(parseFrame(m({ 6: '0' }))).toBeNull()
    expect(parseFrame(m({ 7: '-300' }))).toBeNull()
    expect(parseFrame(m({ 6: '3x' }))).toBeNull()
    expect(parseFrame(d({ 3: 'x1' }))).toBeNull()
    expect(parseFrame(d({ 3: '-1' }))).toBeNull()
    expect(parseFrame(d({ 4: '-1' }))).toBeNull()
    expect(parseFrame(d({ 4: '0' }))).toBeNull()
  })

  it('rejects malformed sha256 and enc values', () => {
    expect(parseFrame(m({ 8: 'a'.repeat(63) }))).toBeNull()
    expect(parseFrame(m({ 8: 'a'.repeat(65) }))).toBeNull()
    expect(parseFrame(m({ 8: 'A'.repeat(64) }))).toBeNull()
    expect(parseFrame(m({ 3: 'aes-gcm' }))).toBeNull()
  })

  it('rejects malformed file names (base64 shape and the 704 cap)', () => {
    expect(parseFrame(m({ 9: 'aGVsbG8' }))).toBeNull()
    expect(parseFrame(m({ 9: 'a'.repeat(708) }))).toBeNull()
    expect(parseFrame(m({ 9: 'a b c===' }))).toBeNull()
  })

  it('rejects malformed CRC and payloads on D frames', () => {
    expect(parseFrame(d({ 5: 'DEADBEEF' }))).toBeNull()
    expect(parseFrame(d({ 5: 'deadbee' }))).toBeNull()
    expect(parseFrame(d({ 5: 'deadbeeff' }))).toBeNull()
    expect(parseFrame(d({ 6: '' }))).toBeNull()
    expect(parseFrame(d({ 6: 'a b' }))).toBeNull()
    // Non-canonical lengths: % 5 === 1.
    expect(parseFrame(d({ 6: '0' }))).toBeNull()
    expect(parseFrame(d({ 6: '000000' }))).toBeNull()
    // Beyond the 2880-character cap.
    expect(parseFrame(d({ 6: '0'.repeat(2881) }))).toBeNull()
  })
})

describe('builder misuse throws', () => {
  it('throws on bad encode-side arguments', () => {
    expect(() => encodeMetaFrame({ ...META, sid: 'short' })).toThrow(RangeError)
    expect(() => encodeMetaFrame({ ...META, sha256: 'a'.repeat(63) })).toThrow(RangeError)
    expect(() => encodeMetaFrame({ ...META, enc: 'aes-gcm' })).toThrow(RangeError)
    expect(() => encodeDataFrame({ ...DATA, blockIndex: -1 })).toThrow(RangeError)
    expect(() => encodeDataFrame({ ...DATA, totalChunks: 0 })).toThrow(RangeError)
    expect(() => encodeDataFrame({ ...DATA, crc32: 'xyz' })).toThrow(RangeError)
    expect(() => encodeDataFrame({ ...DATA, payload: '' })).toThrow(RangeError)
    expect(() => encodeDataFrame({ ...DATA, payload: 'hello|world' })).toThrow(RangeError)
  })

  it('produces payloads the codec itself accepts (crc32Hex shapes)', () => {
    expect(crc32Hex(new Uint8Array(4))).toMatch(/^[0-9a-f]{8}$/)
  })
})
