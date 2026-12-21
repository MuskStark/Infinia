import { describe, expect, it } from 'vitest'

import { IpcError } from '../ipc-contracts.js'
import {
  capturePrimaryFrame,
  CAPTURE_JPEG_QUALITY,
  CAPTURE_MAX_WIDTH,
  type CaptureSourceLike,
  type ImageLike,
  type ScreenCapturerLike,
} from './capture-frame.js'

/** A fake nativeImage thumbnail: a solid colour raster that records resizes. */
function fakeImage(width: number, height: number, bytes = 8): ImageLike {
  const image: ImageLike = {
    isEmpty: () => bytes === 0,
    getSize: () => ({ width, height }),
    resize: (opts) => {
      const target = opts.width ?? width
      const scale = target / width
      return fakeImage(target, Math.max(1, Math.round(height * scale)), bytes)
    },
    toJPEG: (quality) => new Uint8Array([quality ?? 0, width & 0xff, height & 0xff]),
  }
  return image
}

function capturer(sources: CaptureSourceLike[]): ScreenCapturerLike {
  return { getSources: async () => sources }
}

describe('capturePrimaryFrame (specs/qrsync R11, S-07 R30b)', () => {
  it('answers the primary display as a JPEG data URL with the resized dimensions', async () => {
    const calls: string[] = []
    const capturerWithLog: ScreenCapturerLike = {
      getSources: async (opts) => {
        calls.push(JSON.stringify(opts.types))
        return [{ displayId: '7', thumbnail: fakeImage(2560, 1440) }]
      },
    }
    const frame = await capturePrimaryFrame({
      capturer: capturerWithLog,
      primaryDisplayId: () => '7',
    })
    expect(calls).toEqual([JSON.stringify(['screen'])])
    expect(frame.jpeg.startsWith('data:image/jpeg;base64,')).toBe(true)
    // 2560 > 1280: downscaled to the cap, aspect ratio kept (1440 × 0.5 = 720).
    expect(frame.width).toBe(CAPTURE_MAX_WIDTH)
    expect(frame.height).toBe(720)
    // The payload encodes the quality byte so the test sees the constant.
    expect(frame.jpeg.endsWith(Buffer.from([CAPTURE_JPEG_QUALITY, 1280 & 0xff, 720 & 0xff]).toString('base64'))).toBe(true)
  })

  it('keeps a frame already within the cap untouched', async () => {
    const frame = await capturePrimaryFrame({
      capturer: capturer([{ displayId: '1', thumbnail: fakeImage(1000, 800) }]),
      primaryDisplayId: () => '1',
    })
    expect(frame.width).toBe(1000)
    expect(frame.height).toBe(800)
  })

  it('prefers the source whose display id matches the primary display', async () => {
    // Distinguishable sizes: the secondary downscales to 500 wide, the primary to 640.
    const frame = await capturePrimaryFrame({
      capturer: capturer([
        { displayId: '2', thumbnail: fakeImage(1000, 500) },
        { displayId: '5', thumbnail: fakeImage(1280, 640) },
      ]),
      primaryDisplayId: () => '5',
    })
    expect(frame.width).toBe(1280)
    expect(frame.height).toBe(640)
  })

  it('falls back to the first source when no display id matches', async () => {
    const frame = await capturePrimaryFrame({
      capturer: capturer([{ displayId: '9', thumbnail: fakeImage(640, 480) }]),
      primaryDisplayId: () => '4',
    })
    expect(frame.width).toBe(640)
    expect(frame.height).toBe(480)
  })

  it('an empty thumbnail (macOS Screen Recording not granted) is the CAPTURE_FAILED error', async () => {
    await expect(
      capturePrimaryFrame({
        capturer: capturer([{ displayId: '1', thumbnail: fakeImage(800, 600, 0) }]),
        primaryDisplayId: () => '1',
      }),
    ).rejects.toMatchObject({
      code: 'CAPTURE_FAILED',
      message: expect.stringContaining('Screen Recording'),
    })
  })

  it('no screen source at all is also CAPTURE_FAILED', async () => {
    await expect(
      capturePrimaryFrame({ capturer: capturer([]), primaryDisplayId: () => '1' }),
    ).rejects.toMatchObject({ code: 'CAPTURE_FAILED' })
  })

  it('an IpcError from the capturer crosses unchanged', async () => {
    const capturerThatThrows: ScreenCapturerLike = {
      getSources: async () => {
        throw new IpcError('CAPTURE_FAILED', 'desktopCapturer failed')
      },
    }
    await expect(
      capturePrimaryFrame({ capturer: capturerThatThrows, primaryDisplayId: () => '1' }),
    ).rejects.toMatchObject({ code: 'CAPTURE_FAILED', message: 'desktopCapturer failed' })
  })
})
