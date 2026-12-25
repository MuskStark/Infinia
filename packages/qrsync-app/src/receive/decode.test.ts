import { describe, expect, it } from 'vitest'
import {
  CASCADE_BUDGET_MS,
  channelSplit,
  cropImage,
  DecodeCache,
  decodeCascade,
  Dedupe,
  downsampleHalf,
  invertImage,
  quadrants,
  sampleTraits,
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

/** Mostly white with black speckle (every 4th pixel) — like a light screenshot
 *  carrying a QR: grayscale (no colour spread), bright (not dark, mean ≈ 191). */
function blackOnWhite(width: number, height: number): RgbaImage {
  const image = solid(width, height, [255, 255, 255])
  for (let index = 0; index < width * height; index += 4) {
    const base = index * 4
    image.data[base] = 0
    image.data[base + 1] = 0
    image.data[base + 2] = 0
  }
  return image
}

/** Its inverse — white speckle on black (mean ≈ 64 ≤ 96): grayscale and dark,
 *  the "inverted QR" case. Pixel 0 stays black so the inverted stage of the
 *  cascade starts with a white pixel. */
function whiteOnBlack(width: number, height: number): RgbaImage {
  const image = solid(width, height, [0, 0, 0])
  for (let index = 3; index < width * height; index += 4) {
    const base = index * 4
    image.data[base] = 255
    image.data[base + 1] = 255
    image.data[base + 2] = 255
  }
  return image
}

/** Deterministic dark red noise — colourful (big R/G spread) and dark. */
function darkRedNoise(width: number, height: number): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let index = 0; index < width * height; index += 1) {
    data[index * 4] = (index % 2) * 100
    data[index * 4 + 1] = 0
    data[index * 4 + 2] = 0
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

describe('decodeCascade (R14, revision 2026-12-22: cheap stages first)', () => {
  it('runs half-sample → full frame → quadrants → channels → invert, in that order', () => {
    const image = darkRedNoise(400, 400) // colourful and dark: every stage runs
    const widths: number[] = []
    expect(
      decodeCascade(image, (stage) => {
        widths.push(stage.width)
        return null
      }),
    ).toBeNull()
    // ½ (200) + full (400) + 4 quadrants (200) + 3 channels (400) + inverted (400).
    expect(widths).toEqual([200, 400, 200, 200, 200, 200, 400, 400, 400, 400])

    // The half-sample hit wins — it is 5–20× cheaper on the same content.
    let calls = 0
    expect(
      decodeCascade(image, (stage) => {
        calls += 1
        return stage.width === 200 ? 'HALF' : null
      }),
    ).toBe('HALF')
    expect(calls).toBe(1)

    // A full-frame hit stops the cascade at the second call.
    calls = 0
    expect(
      decodeCascade(image, (stage) => {
        calls += 1
        return stage.width === 400 ? 'FULL' : null
      }),
    ).toBe('FULL')
    expect(calls).toBe(2)

    // A quadrant hit wins over the channels (calls 3–6 are the quadrants).
    calls = 0
    expect(
      decodeCascade(image, (stage) => {
        calls += 1
        return calls === 4 ? 'QUAD' : null
      }),
    ).toBe('QUAD')
    expect(calls).toBe(4)
  })

  it('a small frame skips the quadrant stage (≥ 400 px only): half → full → invert', () => {
    const widths: number[] = []
    expect(
      decodeCascade(whiteOnBlack(300, 300), (stage) => {
        widths.push(stage.width)
        return null
      }),
    ).toBeNull()
    // Not colourful → no channels; dark → the invert pass runs.
    expect(widths).toEqual([150, 300, 300])
  })

  it('stops once the cumulative decode time exceeds the budget and answers null (E16b)', () => {
    let clock = 0
    // Every clock read costs 100 ms, so each stage books 100 ms of spend.
    const now = (): number => {
      clock += 100
      return clock
    }
    let calls = 0
    const miss = (): string | null => {
      calls += 1
      return null
    }
    expect(decodeCascade(darkRedNoise(400, 400), miss, now)).toBeNull()
    // Half (100 ms) + full (200 ms total) — past the 150 ms budget, the rest
    // of the cascade is dropped and the tick reads as an unrecognized frame.
    expect(calls).toBe(2)
    expect(CASCADE_BUDGET_MS).toBe(150)
  })

  it('runs every stage while the spend stays under the budget', () => {
    let clock = 0
    const now = (): number => {
      clock += 1
      return clock
    }
    let calls = 0
    expect(
      decodeCascade(darkRedNoise(400, 400), () => {
        calls += 1
        return null
      }, now),
    ).toBeNull()
    expect(calls).toBe(10)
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

describe('sampleTraits / conditional stages (R14 revision, E16c)', () => {
  it('thresholds: spread ≥ 24 reads colourful, mean sampled luminance ≤ 96 reads dark', () => {
    // Grayscale and near-grayscale frames are not colourful.
    expect(sampleTraits(solid(64, 64, [120, 130, 140])).colourful).toBe(false) // spread 20 < 24
    expect(sampleTraits(solid(64, 64, [120, 130, 150])).colourful).toBe(true) // spread 30 ≥ 24
    // Bright frames are not dark; ≤ 96/255 (≈ 38 %) is.
    expect(sampleTraits(solid(64, 64, [100, 100, 100])).dark).toBe(false)
    expect(sampleTraits(solid(64, 64, [90, 90, 90])).dark).toBe(true)
  })

  it('a black-on-white QR frame runs neither the channel split nor the invert pass (E16c)', () => {
    const widths: number[] = []
    expect(
      decodeCascade(blackOnWhite(400, 400), (stage) => {
        widths.push(stage.width)
        return null
      }),
    ).toBeNull()
    // Half + full + 4 quadrants only — grayscale and bright.
    expect(widths).toEqual([200, 400, 200, 200, 200, 200])
  })

  it('a dark inverted QR frame runs the invert pass (E16c)', () => {
    const widths: number[] = []
    const inverted: boolean[] = []
    expect(
      decodeCascade(whiteOnBlack(400, 400), (stage) => {
        widths.push(stage.width)
        inverted.push((stage.data[0] ?? 0) === 255)
        return null
      }),
    ).toBeNull()
    // Not colourful → no channels; dark → the inverted stage runs, last.
    expect(widths).toEqual([200, 400, 200, 200, 200, 200, 400])
    expect(inverted.at(-1)).toBe(true)
  })

  it('a colourful frame runs the RGB channel split', () => {
    const widths: number[] = []
    expect(
      decodeCascade(darkRedNoise(400, 400), (stage) => {
        widths.push(stage.width)
        return null
      }),
    ).toBeNull()
    // The three channel planes sit between the quadrants and the invert pass.
    expect(widths).toEqual([200, 400, 200, 200, 200, 200, 400, 400, 400, 400])
  })
})
