import { describe, expect, it } from 'vitest'

import { IpcError } from '../ipc-contracts.js'
import {
  capturePlan,
  capturePrimaryFrame,
  isRegionOccluded,
  CAPTURE_JPEG_QUALITY,
  CAPTURE_MAX_WIDTH,
  type CaptureSourceLike,
  type ImageLike,
  type LogicalRect,
  type ScreenCapturerLike,
} from './capture-frame.js'

/** A fake nativeImage thumbnail: a solid colour raster that records crops and resizes. */
function fakeImage(width: number, height: number, bytes = 8, log?: string[]): ImageLike {
  const image: ImageLike = {
    isEmpty: () => bytes === 0,
    getSize: () => ({ width, height }),
    crop: (rect) => {
      log?.push(`crop:${JSON.stringify(rect)}`)
      return fakeImage(rect.width, rect.height, bytes, log)
    },
    resize: (opts) => {
      const target = opts.width ?? width
      const scale = target / width
      return fakeImage(target, Math.max(1, Math.round(height * scale)), bytes, log)
    },
    toJPEG: (quality) => new Uint8Array([quality ?? 0, width & 0xff, height & 0xff]),
  }
  return image
}

function capturer(sources: CaptureSourceLike[], seenOptions?: unknown[]): ScreenCapturerLike {
  return {
    getSources: async (options) => {
      seenOptions?.push(options)
      return sources
    },
  }
}

describe('capturePlan (specs/qrsync R11, E16a — on-demand resolution)', () => {
  const displayPx = { width: 3024, height: 1890 }

  it('E16a: a 0.25-wide region grabs the full physical width (min(3024, ceil(1280/0.25)) = 3024)', () => {
    const plan = capturePlan(displayPx, { x: 0, y: 0, w: 0.25, h: 0.5 })
    expect(plan.thumbnailSize).toEqual({ width: 3024, height: 1890 })
    // The crop rect is derived from the normalized region against the physical pixels.
    expect(plan.cropRect).toEqual({ x: 0, y: 0, width: 756, height: 945 })
  })

  it('E16a: a 0.5-wide region grabs 2560 px wide', () => {
    const plan = capturePlan(displayPx, { x: 0, y: 0, w: 0.5, h: 1 })
    expect(plan.thumbnailSize).toEqual({ width: 2560, height: 1600 })
    expect(plan.cropRect).toEqual({ x: 0, y: 0, width: 1512, height: 1890 })
  })

  it('E16a: an omitted region grabs 1280 px wide and crops nothing', () => {
    const plan = capturePlan(displayPx)
    expect(plan.thumbnailSize).toEqual({ width: 1280, height: 800 })
    expect(plan.cropRect).toBeNull()
  })

  it('never asks for more than the physical width and keeps the display aspect ratio', () => {
    // ceil(1280 / 0.1) = 12800 > 3024: clamped to the physical width.
    const plan = capturePlan(displayPx, { x: 0, y: 0, w: 0.1, h: 1 })
    expect(plan.thumbnailSize).toEqual({ width: 3024, height: 1890 })
    // A small display is never upscaled either.
    expect(capturePlan({ width: 800, height: 600 }).thumbnailSize).toEqual({ width: 800, height: 600 })
  })

  it('the crop rect rounds and never collapses to zero', () => {
    const plan = capturePlan({ width: 1000, height: 333 }, { x: 0.33, y: 0.11, w: 0.001, h: 0.5 })
    expect(plan.cropRect).toEqual({ x: 330, y: 37, width: 1, height: 167 })
  })
})

describe('capturePrimaryFrame (specs/qrsync R11, S-07 R30b)', () => {
  it('answers the primary display as raw JPEG bytes with the resized dimensions', async () => {
    const calls: string[] = []
    const seenOptions: unknown[] = []
    const capturerWithLog: ScreenCapturerLike = {
      getSources: async (opts) => {
        seenOptions.push(opts)
        return [{ displayId: '7', thumbnail: fakeImage(2560, 1440, 8, calls) }]
      },
    }
    const frame = await capturePrimaryFrame({
      capturer: capturerWithLog,
      primaryDisplayId: () => '7',
      physicalDisplaySize: () => ({ width: 2560, height: 1440 }),
    })
    // The capturer is asked for exactly the R11 whole-frame resolution.
    expect(seenOptions).toEqual([{ types: ['screen'], thumbnailSize: { width: 1280, height: 720 } }])
    // 2560 > 1280: downscaled to the cap, aspect ratio kept (1440 × 0.5 = 720).
    expect(frame.width).toBe(CAPTURE_MAX_WIDTH)
    expect(frame.height).toBe(720)
    // The payload is the raw JPEG bytes — no base64, no data URL.
    expect(frame.jpeg).toBeInstanceOf(Uint8Array)
    expect(frame.jpeg).toEqual(new Uint8Array([CAPTURE_JPEG_QUALITY, 1280 & 0xff, 720 & 0xff]))
    expect(calls).toEqual([])
  })

  it('keeps a frame already within the cap untouched', async () => {
    const frame = await capturePrimaryFrame({
      capturer: capturer([{ displayId: '1', thumbnail: fakeImage(1000, 800) }]),
      primaryDisplayId: () => '1',
      physicalDisplaySize: () => ({ width: 1000, height: 800 }),
    })
    expect(frame.width).toBe(1000)
    expect(frame.height).toBe(800)
  })

  it('a region is cropped natively out of the captured image before any resize', async () => {
    const calls: string[] = []
    const frame = await capturePrimaryFrame({
      capturer: capturer([{ displayId: '1', thumbnail: fakeImage(3024, 1890, 8, calls) }]),
      primaryDisplayId: () => '1',
      physicalDisplaySize: () => ({ width: 3024, height: 1890 }),
      region: { x: 0, y: 0, w: 0.25, h: 0.5 },
    })
    expect(calls).toEqual([`crop:${JSON.stringify({ x: 0, y: 0, width: 756, height: 945 })}`])
    expect(frame.width).toBe(756)
    expect(frame.height).toBe(945)
    expect(frame.jpeg).toEqual(new Uint8Array([CAPTURE_JPEG_QUALITY, 756 & 0xff, 945 & 0xff]))
  })

  it('the crop rect is derived from the captured image size, not the planned one', async () => {
    // The capturer answers a half-resolution source (e.g. the first-source
    // fallback): the region still maps onto what was actually captured.
    const calls: string[] = []
    const frame = await capturePrimaryFrame({
      capturer: capturer([{ displayId: '9', thumbnail: fakeImage(1512, 945, 8, calls) }]),
      primaryDisplayId: () => '4',
      physicalDisplaySize: () => ({ width: 3024, height: 1890 }),
      region: { x: 0, y: 0, w: 0.25, h: 0.5 },
    })
    expect(calls).toEqual([`crop:${JSON.stringify({ x: 0, y: 0, width: 378, height: 473 })}`])
    expect(frame.width).toBe(378)
    expect(frame.height).toBe(473)
  })

  it('the answered width stays within the cap even when the crop is wider (R11)', async () => {
    // ceil(1280 / 0.9) = 1423 px are grabbed; the 0.9-wide crop is 1281 px —
    // still above the cap, so the answer is resized down to 1280.
    const calls: string[] = []
    const seenOptions: unknown[] = []
    const frame = await capturePrimaryFrame({
      capturer: capturer([{ displayId: '1', thumbnail: fakeImage(1423, 800, 8, calls) }], seenOptions),
      primaryDisplayId: () => '1',
      physicalDisplaySize: () => ({ width: 2560, height: 1440 }),
      region: { x: 0, y: 0, w: 0.9, h: 1 },
    })
    expect(seenOptions).toEqual([{ types: ['screen'], thumbnailSize: { width: 1423, height: 800 } }])
    expect(calls).toEqual([`crop:${JSON.stringify({ x: 0, y: 0, width: 1281, height: 800 })}`])
    expect(frame.width).toBe(CAPTURE_MAX_WIDTH)
    expect(frame.width).toBeLessThanOrEqual(CAPTURE_MAX_WIDTH)
    expect(frame.height).toBe(799)
  })

  it('prefers the source whose display id matches the primary display', async () => {
    // Distinguishable sizes: the secondary stays 500 wide, the primary 640.
    const frame = await capturePrimaryFrame({
      capturer: capturer([
        { displayId: '2', thumbnail: fakeImage(1000, 500) },
        { displayId: '5', thumbnail: fakeImage(1280, 640) },
      ]),
      primaryDisplayId: () => '5',
      physicalDisplaySize: () => ({ width: 1280, height: 640 }),
    })
    expect(frame.width).toBe(1280)
    expect(frame.height).toBe(640)
  })

  it('falls back to the first source when no display id matches', async () => {
    const frame = await capturePrimaryFrame({
      capturer: capturer([{ displayId: '9', thumbnail: fakeImage(640, 480) }]),
      primaryDisplayId: () => '4',
      physicalDisplaySize: () => ({ width: 640, height: 480 }),
    })
    expect(frame.width).toBe(640)
    expect(frame.height).toBe(480)
  })

  it('an empty thumbnail (macOS Screen Recording not granted) is the CAPTURE_FAILED error', async () => {
    await expect(
      capturePrimaryFrame({
        capturer: capturer([{ displayId: '1', thumbnail: fakeImage(800, 600, 0) }]),
        primaryDisplayId: () => '1',
        physicalDisplaySize: () => ({ width: 800, height: 600 }),
      }),
    ).rejects.toMatchObject({
      code: 'CAPTURE_FAILED',
      message: expect.stringContaining('Screen Recording'),
    })
  })

  it('no screen source at all is also CAPTURE_FAILED', async () => {
    await expect(
      capturePrimaryFrame({
        capturer: capturer([]),
        primaryDisplayId: () => '1',
        physicalDisplaySize: () => ({ width: 800, height: 600 }),
      }),
    ).rejects.toMatchObject({ code: 'CAPTURE_FAILED' })
  })

  it('an IpcError from the capturer crosses unchanged', async () => {
    const capturerThatThrows: ScreenCapturerLike = {
      getSources: async () => {
        throw new IpcError('CAPTURE_FAILED', 'desktopCapturer failed')
      },
    }
    await expect(
      capturePrimaryFrame({
        capturer: capturerThatThrows,
        primaryDisplayId: () => '1',
        physicalDisplaySize: () => ({ width: 800, height: 600 }),
      }),
    ).rejects.toMatchObject({ code: 'CAPTURE_FAILED', message: 'desktopCapturer failed' })
  })

  it('answers occluded: false when the caller supplies no occlusion inputs', async () => {
    const frame = await capturePrimaryFrame({
      capturer: capturer([{ displayId: '1', thumbnail: fakeImage(1280, 800) }]),
      primaryDisplayId: () => '1',
      physicalDisplaySize: () => ({ width: 1280, height: 800 }),
    })
    expect(frame.occluded).toBe(false)
  })

  it('carries the occlusion verdict for the requested region (specs/qrsync R11, E16e)', async () => {
    const displayBounds: LogicalRect = { x: 0, y: 0, width: 1280, height: 800 }
    const windowBounds: LogicalRect = { x: 100, y: 100, width: 400, height: 300 }
    const grab = async (region?: { x: number; y: number; w: number; h: number }): Promise<boolean> =>
      (
        await capturePrimaryFrame({
          capturer: capturer([{ displayId: '1', thumbnail: fakeImage(1280, 800) }]),
          primaryDisplayId: () => '1',
          physicalDisplaySize: () => ({ width: 1280, height: 800 }),
          occlusion: { windowBounds, displayBounds },
          ...(region === undefined ? {} : { region }),
        })
      ).occluded
    // The main window covers the top-left quarter → occluded.
    expect(await grab({ x: 0, y: 0, w: 0.3, h: 0.3 })).toBe(true)
    // The centre-right region is clear of the window → not occluded.
    expect(await grab({ x: 0.5, y: 0.5, w: 0.3, h: 0.3 })).toBe(false)
    // No region = the whole display, and the window sits on it → occluded.
    expect(await grab()).toBe(true)
  })
})

describe('isRegionOccluded — the E16e verdict as a pure function', () => {
  const displayBounds: LogicalRect = { x: 0, y: 0, width: 1280, height: 800 }
  const windowBounds: LogicalRect = { x: 100, y: 100, width: 400, height: 300 }

  it('E16e: region {0.5, 0.5, 0.3, 0.3} clears the window at {100,100,400,300} → false', () => {
    expect(isRegionOccluded(windowBounds, displayBounds, { x: 0.5, y: 0.5, w: 0.3, h: 0.3 })).toBe(false)
  })

  it('E16e: region {0, 0, 0.3, 0.3} overlaps the window → true', () => {
    expect(isRegionOccluded(windowBounds, displayBounds, { x: 0, y: 0, w: 0.3, h: 0.3 })).toBe(true)
  })

  it('touching borders do not intersect', () => {
    // Region starts exactly at the window's right/bottom edge.
    expect(
      isRegionOccluded(windowBounds, displayBounds, { x: 0.390625, y: 0.125, w: 0.078125, h: 0.125 }),
    ).toBe(false)
    // Region ends exactly at the window's left/top edge.
    expect(isRegionOccluded(windowBounds, displayBounds, { x: 0, y: 0, w: 0.078125, h: 0.125 })).toBe(false)
  })

  it('no region = the whole display: a window on the display occludes it', () => {
    expect(isRegionOccluded(windowBounds, displayBounds, null)).toBe(true)
    // …but a fully off-display window never does.
    expect(isRegionOccluded({ x: 2000, y: 100, width: 400, height: 300 }, displayBounds, null)).toBe(false)
  })

  it('a window entirely on another display does not occlude a primary-display region', () => {
    expect(
      isRegionOccluded({ x: 2000, y: 100, width: 400, height: 300 }, displayBounds, {
        x: 0,
        y: 0,
        w: 0.5,
        h: 0.5,
      }),
    ).toBe(false)
    // A window straddling the display boundary does overlap the display's edge.
    expect(
      isRegionOccluded({ x: 1200, y: 0, width: 400, height: 300 }, displayBounds, { x: 0.9, y: 0, w: 0.1, h: 1 }),
    ).toBe(true)
  })

  it('translates by the display bounds origin (the window rect is global)', () => {
    // A primary display that does not sit at the global origin.
    const rightHandDisplay: LogicalRect = { x: 1440, y: 0, width: 1280, height: 800 }
    const windowOnIt: LogicalRect = { x: 1500, y: 100, width: 400, height: 300 }
    expect(isRegionOccluded(windowOnIt, rightHandDisplay, null)).toBe(true)
    expect(isRegionOccluded(windowOnIt, rightHandDisplay, { x: 0.5, y: 0.5, w: 0.3, h: 0.3 })).toBe(false)
    // The same window rect against a display at the origin is far away.
    expect(isRegionOccluded(windowOnIt, displayBounds, null)).toBe(false)
  })

  it('answers false without a live window', () => {
    expect(isRegionOccluded(null, displayBounds, null)).toBe(false)
    expect(isRegionOccluded(null, displayBounds, { x: 0, y: 0, w: 1, h: 1 })).toBe(false)
  })
})
