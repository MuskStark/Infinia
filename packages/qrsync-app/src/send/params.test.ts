import { describe, expect, it } from 'vitest'
import { positionOf } from '../protocol.js'
import { blocksPlayedAt, clampChunk, clampFps, estimateSeconds, passEndOf } from './params.js'

describe('clampChunk (R3)', () => {
  it('keeps the protocol window [300, 2300] and the per-ECC caps', () => {
    expect(clampChunk(600, 'M')).toBe(600)
    expect(clampChunk(100, 'M')).toBe(300)
    expect(clampChunk(9999, 'L')).toBe(2300)
    expect(clampChunk(9999, 'M')).toBe(1800)
    expect(clampChunk(9999, 'Q')).toBe(1250)
    expect(clampChunk(9999, 'H')).toBe(950)
    // Downgrading the ECC clamps the current value (digest §2.6).
    expect(clampChunk(1700, 'H')).toBe(950)
    expect(clampChunk(1400, 'Q')).toBe(1250)
  })
})

describe('clampFps (R12)', () => {
  it('keeps 1–30 with the default 8', () => {
    expect(clampFps(8)).toBe(8)
    expect(clampFps(0)).toBe(1)
    expect(clampFps(-5)).toBe(1)
    expect(clampFps(45)).toBe(30)
    expect(clampFps(Number.NaN)).toBe(8)
  })
})

describe('estimateSeconds (R12)', () => {
  it('applies the ceil(deflate / (chunk·fps·stride) × 1.05) formula', () => {
    expect(estimateSeconds(4800, 600, 8, 'single')).toBe(Math.ceil((4800 / (600 * 8 * 1)) * 1.05))
    expect(estimateSeconds(4800, 600, 8, 'grid')).toBe(Math.ceil((4800 / (600 * 8 * 4)) * 1.05))
    expect(estimateSeconds(4800, 600, 8, 'color')).toBe(Math.ceil((4800 / (600 * 8 * 3)) * 1.05))
    expect(estimateSeconds(0, 600, 8, 'single')).toBe(0)
  })
})

describe('passEndOf (digest §2.8; card R6/R13)', () => {
  it('is K + ceil(K/10) + 50 blocks, and totalFrames = positionOf(endBlock) + 101', () => {
    const { endBlock, totalFrames } = passEndOf(1)
    expect(endBlock).toBe(1 + 1 + 50)
    expect(totalFrames).toBe(positionOf(52) + 101)
    const big = passEndOf(1000)
    expect(big.endBlock).toBe(1000 + 100 + 50)
    // The total frames cover the pass end: the block index of the last D
    // position before totalFrames is at least endBlock - 1.
    expect(big.totalFrames).toBeGreaterThan(positionOf(big.endBlock - 1))
  })
})

describe('blocksPlayedAt (digest §6 status line)', () => {
  it('counts D positions, skipping the M slots', () => {
    expect(blocksPlayedAt(0)).toBe(0)
    expect(blocksPlayedAt(1)).toBe(1)
    expect(blocksPlayedAt(100)).toBe(100)
    expect(blocksPlayedAt(101)).toBe(100)
    expect(blocksPlayedAt(102)).toBe(101)
  })
})
