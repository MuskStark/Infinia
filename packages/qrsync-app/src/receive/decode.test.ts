import { describe, expect, it } from 'vitest'
import {
  channelSplit,
  cropImage,
  DecodeCache,
  decodeCascade,
  Dedupe,
  downsampleHalf,
  invertImage,
  quadrants,
  sampledHash,
  toGray,
  type RgbaImage,
} from './decode.js'

/** A solid RGBA image. */
function solid(width: number, height: number, rgb: [number, number, number]): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let index = 0; index < width * height; index += 1) {
    data[index * 4] = rgb[0]
    data[index * 4 + 1] = rgb[1]
    data[index * 4 + 2] = rgb[2]
    data[index * 4 + 3] = 255
  }
  return { width, height, data }
}

/** A two-half image: top half red, bottom half blue. */
function halfRedBlue(width: number, height: number): RgbaImage {
  const image = solid(width, height, [255, 0, 0])
  for (let y = Math.floor(height / 2); y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const base = (y * width + x) * 4
      image.data[base] = 0
      image.data[base + 2] = 255
    }
  }
  return image
}

describe('sampledHash / DecodeCache (digest §7 content-hash skip)', () => {
  it('identical images hash equal, different images differ', () => {
    const a = solid(64, 64, [10, 20, 30])
    const b = solid(64, 64, [10, 20, 30])
    const c = solid(64, 64, [10, 20, 31])
    expect(sampledHash(a)).toBe(sampledHash(b))
    expect(sampledHash(a)).not.toBe(sampledHash(c))
  })

  it('the cache skips unchanged frames and decodes changed ones; reset re-decodes', () => {
    const cache = new DecodeCache()
    const frame = solid(32, 32, [0, 0, 0])
    expect(cache.changed(frame)).toBe(true)
    expect(cache.changed(solid(32, 32, [0, 0, 0]))).toBe(false)
    expect(cache.changed(solid(32, 32, [255, 255, 255]))).toBe(true)
    cache.reset()
    expect(cache.changed(solid(32, 32, [255, 255, 255]))).toBe(true)
  })
})

describe('pure image ops (digest §9 painter/scanner)', () => {
  it('downsample(0.5) halves dimensions and samples the expected source pixels', () => {
    const image = halfRedBlue(8, 8)
    const half = downsampleHalf(image)
    expect(half.width).toBe(4)
    expect(half.height).toBe(4)
    // Top rows average red (255,0,0); bottom rows average blue (0,0,255).
    const topBase = (0 * half.width + 0) * 4
    expect([half.data[topBase], half.data[topBase + 1], half.data[topBase + 2]]).toEqual([255, 0, 0])
    const bottomBase = (3 * half.width + 0) * 4
    expect([half.data[bottomBase], half.data[bottomBase + 1], half.data[bottomBase + 2]]).toEqual([0, 0, 255])
  })

  it('invert flips RGB and preserves alpha', () => {
    const inverted = invertImage(solid(2, 2, [10, 20, 255]))
    expect([inverted.data[0], inverted.data[1], inverted.data[2], inverted.data[3]]).toEqual([245, 235, 0, 255])
  })

  it('cropImage extracts the exact sub-rectangle', () => {
    const image = halfRedBlue(8, 8)
    const bottom = cropImage(image, 0, 4, 8, 4)
    expect(bottom.width).toBe(8)
    expect(bottom.height).toBe(4)
    expect([bottom.data[0], bottom.data[1], bottom.data[2]]).toEqual([0, 0, 255])
  })

  it('channelSplit reproduces each channel value into all three planes', () => {
    const gray = channelSplit(solid(2, 2, [30, 90, 200]), 1)
    expect([gray.data[0], gray.data[1], gray.data[2]]).toEqual([90, 90, 90])
  })

  it('toGray computes the luminance blend (clamped-array rounding applies)', () => {
    const gray = toGray(solid(1, 1, [255, 0, 0]))
    expect(gray.data[0]).toBe(76)
  })

  it('quadrants split a half-red-blue frame into the four exact sub-rectangles', () => {
    const image = halfRedBlue(400, 400)
    const [tl, tr, bl, br] = quadrants(image)
    expect([tl?.width, tl?.height]).toEqual([200, 200])
    expect([tl?.data[0], tl?.data[2]]).toEqual([255, 0])
    expect([br?.data[0], br?.data[2]]).toEqual([0, 255])
    expect(tr?.data[0]).toBe(255)
    expect(bl?.data[2]).toBe(255)
  })
})

describe('Dedupe (digest §9)', () => {
  it('accepts the first, suppresses repeats, accepts a different text, and A→B→A survives', () => {
    const dedupe = new Dedupe()
    expect(dedupe.accept('FYQ3|M|a')).toBe(true)
    expect(dedupe.accept('FYQ3|M|a')).toBe(false)
    expect(dedupe.accept('FYQ3|D|a')).toBe(true)
    expect(dedupe.accept('FYQ3|M|a')).toBe(true)
    dedupe.reset()
    expect(dedupe.accept('FYQ3|M|a')).toBe(true)
  })
})

describe('decodeCascade (R14)', () => {
  it('prefers the full frame; then quadrants, channels, downsample, and invert in order', () => {
    let calls = 0
    const miss = (): string | null => {
      calls += 1
      return null
    }
    const image = solid(400, 400, [255, 255, 255])
    expect(decodeCascade(image, miss)).toBeNull()
    // full + 4 quadrants + 3 channels + half + inverted.
    expect(calls).toBe(10)

    // A full-frame hit stops the cascade at the first call.
    calls = 0
    expect(
      decodeCascade(image, (gray) => {
        calls += 1
        return gray.width === 400 ? 'FULL' : null
      }),
    ).toBe('FULL')
    expect(calls).toBe(1)

    // A quadrant hit wins over the channels.
    calls = 0
    expect(
      decodeCascade(image, (gray) => {
        calls += 1
        return gray.width === 200 ? 'QUAD' : null
      }),
    ).toBe('QUAD')
    expect(calls).toBe(2)

    // A small frame skips the quadrant stage (≥ 400 px only): full + 3 channels + inverted.
    calls = 0
    expect(
      decodeCascade(solid(300, 300, [0, 0, 0]), (gray) => {
        calls += 1
        return gray.width === 300 ? 'SMALL' : null
      }),
    ).toBe('SMALL')
    expect(calls).toBe(1)
  })

  it('an inverted-image hit answers from the last stage', () => {
    // The image is white-on-black; only the inverted grayscale decodes.
    const image = solid(100, 100, [0, 0, 0])
    const seen: number[] = []
    const result = decodeCascade(image, (gray) => {
      seen.push(gray.data[0] ?? 0)
      return gray.data[0] === 255 ? 'INVERTED' : null
    })
    expect(result).toBe('INVERTED')
    expect(seen.at(-1)).toBe(255)
  })
})
