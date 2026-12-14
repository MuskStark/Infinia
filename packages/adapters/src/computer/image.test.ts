import { describe, expect, it } from 'vitest'
import sharp from 'sharp'

import { createScreenshotEncoder, runScreenshotLadder } from './image.js'

/**
 * Screenshot ladder tests (specs/computer R11, E12): while the JPEG base64
 * stays over 512 KiB the long side steps 1280 → 1024 → 768; still over means
 * no image. The pure ladder runs on a fake `step`; two fixtures exercise the
 * real sharp encoder.
 */

describe('runScreenshotLadder (R11)', () => {
  it('E12: descends 1280 → 1024 → 768 and keeps the first frame that fits', async () => {
    const widths: number[] = []
    const image = await runScreenshotLadder(async (width) => {
      widths.push(width)
      const chars = width === 1280 ? 700 * 1024 : width === 1024 ? 600 * 1024 : 500 * 1024
      return { width, height: width / 2, base64: 'a'.repeat(chars) }
    })
    expect(widths).toEqual([1280, 1024, 768])
    expect(image).toEqual({
      mediaType: 'image/jpeg',
      width: 768,
      height: 384,
      contentBase64: 'a'.repeat(500 * 1024),
    })
  })

  it('E12: still over the cap at 768 → no image', async () => {
    const widths: number[] = []
    const image = await runScreenshotLadder(async (width) => {
      widths.push(width)
      return { width, height: width, base64: 'a'.repeat(600 * 1024) }
    })
    expect(widths).toEqual([1280, 1024, 768])
    expect(image).toBeUndefined()
  })

  it('stops at the first rung when it already fits', async () => {
    const widths: number[] = []
    const image = await runScreenshotLadder(async (width) => {
      widths.push(width)
      return { width, height: width / 2, base64: 'a'.repeat(10) }
    })
    expect(widths).toEqual([1280])
    expect(image?.mediaType).toBe('image/jpeg')
  })
})

describe('createScreenshotEncoder (R11, real sharp)', () => {
  it('downscales a large noisy PNG to a JPEG whose long side is 1280 and fits the cap', async () => {
    const png = await sharp({
      create: {
        width: 3200,
        height: 2000,
        channels: 3,
        background: { r: 128, g: 128, b: 128 },
        noise: { type: 'gaussian', mean: 128, sigma: 12 },
      },
    })
      .png()
      .toBuffer()
    const image = await createScreenshotEncoder()(png)
    expect(image).toBeDefined()
    if (image === undefined) return
    expect(image.mediaType).toBe('image/jpeg')
    expect(image.width).toBe(1280)
    expect(image.height).toBe(800)
    expect(image.contentBase64.length).toBeLessThanOrEqual(512 * 1024)
  })

  it('never enlarges a small image (200×100 stays 200×100)', async () => {
    const png = await sharp({ create: { width: 200, height: 100, channels: 3, background: { r: 40, g: 90, b: 200 } } })
      .png()
      .toBuffer()
    const image = await createScreenshotEncoder()(png)
    expect(image).toBeDefined()
    if (image === undefined) return
    expect(image.width).toBe(200)
    expect(image.height).toBe(100)
    expect(image.mediaType).toBe('image/jpeg')
  })
})
