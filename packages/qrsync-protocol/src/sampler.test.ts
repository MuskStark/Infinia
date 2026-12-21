import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { blockIndexOf, encodeBlock, positionOf, sampleMembers } from './sampler.js'

/**
 * The fountain sampler's interop contract (specs/qrsync 线协议 喷泉码, E3):
 * all 290 Java-sampled membership tables of `parity-v2.json` must reproduce
 * exactly, encoded blocks equal the XOR of their members, and the playback
 * position ↔ block-index mapping round-trips at the boundary set (E2).
 */

interface ParityEntry {
  readonly k: number
  readonly blockIndex: number
  readonly chunks: readonly number[]
}

interface ParityFixture {
  readonly spec: string
  readonly entries: readonly ParityEntry[]
}

/** The interop fixture: old-implementation DATA (not code), read at test time. */
function loadFixture(): ParityFixture {
  const raw = readFileSync(fileURLToPath(new URL('./testing/parity-v2.json', import.meta.url)), 'utf8')
  return JSON.parse(raw) as ParityFixture
}

const fixture = loadFixture()

describe('fountain sampler parity (E3)', () => {
  it('reproduces all 290 fixture membership tables exactly', () => {
    expect(fixture.spec).toBe('FYQ2')
    expect(fixture.entries.length).toBe(290)
    const sampledKinds = new Set<number>()
    for (const entry of fixture.entries) {
      const members = sampleMembers(entry.blockIndex, entry.k)
      expect(JSON.stringify(members)).toBe(JSON.stringify([...entry.chunks]))
      // Well-formedness smoke: distinct members within range, degree ≤ min(K, 16).
      expect(members.length).toBeGreaterThanOrEqual(1)
      expect(members.length).toBeLessThanOrEqual(Math.min(entry.k, 16))
      expect(new Set(members).size).toBe(members.length)
      for (const member of members) expect(member).toBeGreaterThanOrEqual(0)
      for (const member of members) expect(member).toBeLessThan(entry.k)
      sampledKinds.add(entry.k)
    }
    expect([...sampledKinds].sort((a, b) => a - b)).toEqual([1, 2, 3, 7, 15, 16, 17, 100, 101, 1000])
  })

  it('is deterministic across calls', () => {
    expect(sampleMembers(123456, 1000)).toEqual(sampleMembers(123456, 1000))
  })
})

describe('encodeBlock', () => {
  it('returns the systematic chunk itself below K', () => {
    const chunks = [new Uint8Array([1, 2, 3, 4]), new Uint8Array([5, 6, 7, 8])]
    const block = encodeBlock(1, chunks, 4)
    expect(Array.from(block)).toEqual([5, 6, 7, 8])
  })

  it('equals the XOR of the sampled members above K', () => {
    const chunks = [
      new Uint8Array([0xff, 0x00, 0xaa, 0x55]),
      new Uint8Array([0x0f, 0xf0, 0x33, 0xcc]),
      new Uint8Array([0x55, 0x55, 0x55, 0x55]),
    ]
    for (const blockIndex of [3, 4, 5, 10, 100, 12345]) {
      const members = sampleMembers(blockIndex, 3)
      const expected = new Uint8Array(4)
      for (const member of members) {
        const bytes = chunks[member] ?? []
        for (let i = 0; i < 4; i += 1) expected[i] = (expected[i] ?? 0) ^ (bytes[i] ?? 0)
      }
      expect(Array.from(encodeBlock(blockIndex, chunks, 4))).toEqual(Array.from(expected))
    }
  })
})

describe('playback position ↔ block index (E2)', () => {
  it('round-trips the boundary set and never lands on an M position', () => {
    for (const blockIndex of [0, 1, 99, 100, 101, 102, 201, 202, 5000]) {
      const position = positionOf(blockIndex)
      expect(blockIndexOf(position)).toBe(blockIndex)
      expect(position % 101).not.toBe(0)
    }
  })

  it('maps M positions to null and early positions to the ordinals', () => {
    expect(blockIndexOf(0)).toBeNull()
    expect(blockIndexOf(101)).toBeNull()
    expect(blockIndexOf(1)).toBe(0)
    expect(blockIndexOf(100)).toBe(99)
    expect(blockIndexOf(102)).toBe(100)
  })
})

describe('parity fixture file hygiene', () => {
  it('is a single-line minified copy of the interop data', () => {
    const raw = readFileSync(fileURLToPath(new URL('./testing/parity-v2.json', import.meta.url)), 'utf8')
    expect(raw.split('\n').length).toBe(1)
  })
})
