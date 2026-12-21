import { describe, expect, it } from 'vitest'
import { bitmapOf, paintColor, paintGrid, paintSingle, QUIET_ZONE_MODULES, scaleOf, sharedVersion } from './painter.js'

/** The pixel at (x, y) as [r, g, b]. */
function pixelOf(painted: { pixels: Uint8ClampedArray; width: number }, x: number, y: number): [number, number, number] {
  const base = (y * painted.width + x) * 4
  return [painted.pixels[base] ?? 255, painted.pixels[base + 1] ?? 255, painted.pixels[base + 2] ?? 255]
}

const TARGET = 400

describe('bitmapOf', () => {
  it('gives the module grid and a forced version when asked', () => {
    const natural = bitmapOf('hello', 'M')
    expect(natural.size).toBeGreaterThan(20)
    // A version-2 code is 25 modules across.
    expect(bitmapOf('hello', 'M', 2).size).toBe(25)
  })
})

describe('sharedVersion (digest §2.6 createQrSameVersion)', () => {
  it('returns at least the longest text\'s natural version', () => {
    const short = bitmapOf('a', 'M').size
    const long = bitmapOf('x'.repeat(400), 'M').size
    const version = sharedVersion(['a', 'x'.repeat(400)], 'M')
    expect(bitmapOf('a', 'M', version).size).toBeGreaterThanOrEqual(short)
    expect(bitmapOf('x'.repeat(400), 'M', version).size).toBe(long)
  })
})

describe('scaleOf', () => {
  it('floors the module scale over modules + 8, never below 1', () => {
    expect(scaleOf(25, 400)).toBe(Math.floor(400 / 33))
    expect(scaleOf(177, 21)).toBe(1)
  })
})

describe('paintSingle (R13)', () => {
  it('renders a 4-module white quiet zone and black module pixels', () => {
    const bitmap = bitmapOf('hello, air-gapped world', 'M')
    const painted = paintSingle('hello, air-gapped world', 'M', TARGET)
    expect(painted.width).toBe(painted.height)
    expect(painted.width).toBe((bitmap.size + QUIET_ZONE_MODULES * 2) * scaleOf(bitmap.size, TARGET))
    // Every pixel of the quiet zone border is white.
    for (let index = 0; index < QUIET_ZONE_MODULES * scaleOf(bitmap.size, TARGET); index += 1) {
      expect(pixelOf(painted, index, 0)).toEqual([255, 255, 255])
      expect(pixelOf(painted, 0, index)).toEqual([255, 255, 255])
    }
    // A dark module paints black: find one via the bitmap.
    let found: Array<[number, number]> = []
    outer: for (let my = 0; my < bitmap.size; my += 1) {
      for (let mx = 0; mx < bitmap.size; mx += 1) {
        if (bitmap.isDark(mx, my)) {
          found = [[mx, my]]
          break outer
        }
      }
    }
    const scale = scaleOf(bitmap.size, TARGET)
    const [mx, my] = found[0]!
    const px = (QUIET_ZONE_MODULES + mx) * scale
    const py = (QUIET_ZONE_MODULES + my) * scale
    expect(pixelOf(painted, px, py)).toEqual([0, 0, 0])
  })
})

describe('paintGrid (R13 网格)', () => {
  it('lays four codes of the same size out with a ≥8px white gap', () => {
    const texts = ['one', 'two', 'three', 'four']
    const painted = paintGrid(texts, 'M', TARGET)
    const size = bitmapOf(texts[0]!, 'M', sharedVersion(texts, 'M')).size
    const scale = scaleOf(size, Math.floor((TARGET - Math.round(TARGET * 0.01)) / 2))
    const side = (size + QUIET_ZONE_MODULES * 2) * scale
    const gap = Math.max(8, Math.round(TARGET * 0.01))
    expect(painted.width).toBeGreaterThanOrEqual(side * 2 + gap)
    expect(painted.height).toBeGreaterThanOrEqual(side * 2 + gap)
    // The horizontal gap between the two top cells is pure white for a pixel column
    // inside the gap band at the row's vertical centre.
    const midY = Math.floor(side / 2)
    const gapColumn = Math.floor((painted.width - side * 2 - gap) / 2) + side + Math.floor(gap / 2)
    expect(pixelOf(painted, gapColumn, midY)).toEqual([255, 255, 255])
    // All four bitmaps share one size.
    for (const text of texts) {
      expect(bitmapOf(text, 'M', sharedVersion(texts, 'M')).size).toBe(size)
    }
  })
})

describe('paintColor (R13 RGB 三通道, experimental)', () => {
  it('modulates each channel and keeps untouched pixels pure white', () => {
    // A solid dark bitmap per channel: one all-dark code darkens exactly one
    // channel of every module pixel.
    const painted = paintColor(
      ['A'.repeat(100), 'B'.repeat(100), 'C'.repeat(100)],
      'L',
      TARGET,
    )
    let pureWhite = 0
    let mixed = 0
    for (let index = 0; index < painted.width * painted.height; index += 1) {
      const r = painted.pixels[index * 4] ?? 255
      const g = painted.pixels[index * 4 + 1] ?? 255
      const b = painted.pixels[index * 4 + 2] ?? 255
      if (r === 255 && g === 255 && b === 255) pureWhite += 1
      else mixed += 1
      // A pixel is either pure white or has at least one zero channel.
      if (!(r === 255 && g === 255 && b === 255)) {
        expect(r === 0 || g === 0 || b === 0).toBe(true)
      }
    }
    expect(mixed).toBeGreaterThan(0)
    expect(pureWhite).toBeGreaterThan(0)
  })
})
