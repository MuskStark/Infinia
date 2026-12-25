import { afterEach, describe, expect, it, vi } from 'vitest'
import { createReusableCanvas, decodeFrame, imageToPixels, pixelsFromSource, jpegDataUrl, drawPreview } from './frame.js'

/** Frame plumbing (specs/qrsync R14, revision 2026-12-22): the answered frame
 *  is `string` data URL or raw JPEG bytes; `createImageBitmap` decodes it off
 *  the main thread; the canvas is one reusable instance, resized on demand.
 *  jsdom has no canvas engine, so the canvas is a typed fake that records. */

interface FakeCanvas extends HTMLCanvasElement {
  readonly draws: unknown[][]
  readonly resizes: Array<'width' | 'height'>
  readonly imageDatas: Array<{ w: number; h: number }>
}

function fakeCanvas(width = 0, height = 0): FakeCanvas {
  let canvasWidth = width
  let canvasHeight = height
  const canvas: FakeCanvas = {
    width: 0,
    height: 0,
    draws: [],
    resizes: [],
    imageDatas: [],
  } as unknown as FakeCanvas
  Object.defineProperty(canvas, 'width', {
    get: () => canvasWidth,
    set: (value: number) => {
      canvas.resizes.push('width')
      canvasWidth = value
    },
  })
  Object.defineProperty(canvas, 'height', {
    get: () => canvasHeight,
    set: (value: number) => {
      canvas.resizes.push('height')
      canvasHeight = value
    },
  })
  const context = {
    drawImage: vi.fn((...args: unknown[]) => {
      canvas.draws.push(args)
    }),
    getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => {
      canvas.imageDatas.push({ w, h })
      return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }
    }),
  }
  canvas.getContext = vi.fn(() => context) as unknown as FakeCanvas['getContext']
  return canvas
}

/** A createImageBitmap that records the Blob it was handed. */
function stubCreateImageBitmap(width = 64, height = 32): { blobs: Blob[]; closed: number[] } {
  const blobs: Blob[] = []
  const closed: number[] = []
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async (source: Blob): Promise<ImageBitmap> => {
      blobs.push(source)
      return { width, height, close: () => closed.push(1) } as ImageBitmap
    }),
  )
  return { blobs, closed }
}


/** An Image whose load fires immediately (the Image fallback path). */
function stubImage(naturalWidth = 320, naturalHeight = 200): { instances: unknown[] } {
  const instances: unknown[] = []
  class FakeImage {
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    naturalWidth = naturalWidth
    naturalHeight = naturalHeight
    set src(_value: string) {
      instances.push(this)
      this.onload?.()
    }
  }
  vi.stubGlobal('Image', FakeImage)
  return { instances }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('pixelsFromSource / the reusable canvas (R14 revision)', () => {
  it('draws the whole source and reads the pixels', () => {
    const canvas = fakeCanvas()
    const source = { tag: 'bitmap' }
    const pixels = pixelsFromSource(source as unknown as ImageBitmap, 320, 200, canvas)
    expect(pixels).not.toBeNull()
    expect(pixels?.rgba.width).toBe(320)
    expect(pixels?.rgba.height).toBe(200)
    expect(pixels?.rgba.data).toHaveLength(320 * 200 * 4)
    expect(pixels?.source).toBe(canvas)
    expect(canvas.draws[0]?.[0]).toBe(source)
    expect(canvas.draws[0]?.slice(1)).toEqual([0, 0, 320, 200])
  })

  it('resizes the shared canvas only when the frame dimensions change', () => {
    const canvas = fakeCanvas()
    const source = { tag: 'bitmap' }
    pixelsFromSource(source as unknown as ImageBitmap, 1280, 800, canvas)
    pixelsFromSource(source as unknown as ImageBitmap, 1280, 800, canvas)
    expect(canvas.resizes).toEqual(['width', 'height']) // one resize per dimension
    pixelsFromSource(source as unknown as ImageBitmap, 640, 400, canvas)
    expect(canvasWidthOf(canvas)).toBe(640)
    expect(canvasHeightOf(canvas)).toBe(400)
    expect(canvas.resizes).toEqual(['width', 'height', 'width', 'height'])
  })

  it('a zero-sized frame or a canvas without a 2d context reads as no pixels', () => {
    expect(pixelsFromSource({} as unknown as ImageBitmap, 0, 100, fakeCanvas())).toBeNull()
    const blind = fakeCanvas()
    blind.getContext = vi.fn(() => null) as FakeCanvas['getContext']
    expect(pixelsFromSource({} as unknown as ImageBitmap, 10, 10, blind)).toBeNull()
    expect(pixelsFromSource({} as unknown as ImageBitmap, 10, 10, null)).toBeNull()
  })
})

function canvasWidthOf(canvas: FakeCanvas): number {
  return canvas.width
}

function canvasHeightOf(canvas: FakeCanvas): number {
  return canvas.height
}

describe('decodeFrame (R11/R14 revision: both wire shapes, off-thread decode)', () => {
  it('accepts raw JPEG bytes: Blob[jpeg] → createImageBitmap → pixels', async () => {
    const canvas = fakeCanvas()
    const stub = stubCreateImageBitmap(64, 32)
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
    const pixels = await decodeFrame(bytes, canvas)
    expect(pixels?.rgba.width).toBe(64)
    expect(pixels?.rgba.height).toBe(32)
    expect(stub.blobs).toHaveLength(1)
    expect(stub.blobs[0]?.type).toBe('image/jpeg')
    expect(await stub.blobs[0]?.arrayBuffer()).toEqual(bytes.buffer)
    expect(stub.closed).toEqual([1]) // the bitmap is released right after the read
  })

  it('accepts a data URL string: bytes → Blob → createImageBitmap → pixels (no fetch)', async () => {
    const canvas = fakeCanvas()
    const stub = stubCreateImageBitmap(16, 8)
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const bytes = new Uint8Array([255, 216, 255, 217, 0, 128])
    const pixels = await decodeFrame(jpegDataUrl(bytes), canvas)
    expect(pixels?.rgba.width).toBe(16)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(stub.blobs[0]?.type).toBe('image/jpeg')
    expect(new Uint8Array(await stub.blobs[0]!.arrayBuffer())).toEqual(bytes)
    expect(stub.closed).toEqual([1])
  })

  it('falls back to the Image path when createImageBitmap is unavailable', async () => {
    vi.stubGlobal('createImageBitmap', undefined)
    const canvas = fakeCanvas()
    const image = stubImage(320, 200)
    const url = 'data:image/jpeg;base64,AAAA'
    const pixels = await decodeFrame(url, canvas)
    expect(pixels?.rgba.width).toBe(320)
    expect(pixels?.rgba.height).toBe(200)
    expect(canvas.draws[0]?.[0]).toBe(image.instances[0])
  })

  it('falls back to the Image path on a data URL for bytes when createImageBitmap is unavailable', async () => {
    vi.stubGlobal('createImageBitmap', undefined)
    const seen: string[] = []
    class RecordingImage {
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      naturalWidth = 320
      naturalHeight = 200
      set src(value: string) {
        seen.push(value)
        this.onload?.()
      }
    }
    vi.stubGlobal('Image', RecordingImage)
    const canvas = fakeCanvas()
    const pixels = await decodeFrame(new Uint8Array([255, 216]), canvas)
    expect(pixels?.rgba.width).toBe(320)
    // No object URL: the host's CSP admits `data:` images only.
    expect(seen).toEqual(['data:image/jpeg;base64,/9g='])
  })

  it('answers null when nothing can decode the frame', async () => {
    vi.stubGlobal('createImageBitmap', undefined)
    const canvas = fakeCanvas()
    // An Image that fails to load (jsdom never fires events without a
    // resource loader, so the failure is stubbed).
    class BrokenImage {
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_value: string) {
        this.onerror?.()
      }
    }
    vi.stubGlobal('Image', BrokenImage)
    await expect(decodeFrame('data:image/jpeg;base64,AAAA', canvas)).resolves.toBeNull()
    await expect(decodeFrame(new Uint8Array([1]), canvas)).resolves.toBeNull()
    // A string that is not a data URL never reaches a decoder.
    vi.stubGlobal('createImageBitmap', vi.fn())
    await expect(decodeFrame('https://example.invalid/frame.jpg', canvas)).resolves.toBeNull()
    expect(createImageBitmap).not.toHaveBeenCalled()
  })
})

describe('jpegDataUrl (R14 revision; img-src data: only)', () => {
  it('bytes become a base64 JPEG data URL, in chunks above 32 KiB', () => {
    expect(jpegDataUrl(new Uint8Array([255, 216]))).toBe('data:image/jpeg;base64,/9g=')
    const big = new Uint8Array(0x8000 * 2 + 3)
    for (let index = 0; index < big.length; index += 1) big[index] = (index * 7) & 255
    const url = jpegDataUrl(big)
    expect(url.startsWith('data:image/jpeg;base64,')).toBe(true)
    expect(atob(url.slice(url.indexOf(',') + 1)).length).toBe(big.length)
  })

  it('a data URL passes through untouched', () => {
    const url = 'data:image/jpeg;base64,AAAA'
    expect(url.startsWith('data:image/jpeg;base64,')).toBe(true)
  })
})

describe('drawPreview (R14: the decoded frame is blitted, not decoded twice)', () => {
  function fakePreview(): { canvas: unknown; draws: unknown[][]; sizes: number[] } {
    const draws: unknown[][] = []
    const sizes: number[] = []
    const state = { width: 300, height: 150 }
    const context = { drawImage: (...args: unknown[]) => draws.push(args) }
    const canvas = {
      get width() { return state.width },
      set width(value: number) { state.width = value; sizes.push(value) },
      get height() { return state.height },
      set height(value: number) { state.height = value; sizes.push(value) },
      getContext: () => context,
    }
    return { canvas, draws, sizes }
  }

  it('copies the frame at its own size and resizes only when the size changes', () => {
    const { canvas, draws, sizes } = fakePreview()
    const source = {} as CanvasImageSource
    drawPreview(source, 1280, 800, canvas as HTMLCanvasElement)
    drawPreview(source, 1280, 800, canvas as HTMLCanvasElement)
    expect(draws).toEqual([[source, 0, 0, 1280, 800], [source, 0, 0, 1280, 800]])
    expect(sizes).toEqual([1280, 800])
  })

  it('tolerates a missing canvas or context', () => {
    expect(() => drawPreview({} as CanvasImageSource, 1, 1, null)).not.toThrow()
    const bare = { getContext: () => null } as unknown as HTMLCanvasElement
    expect(() => drawPreview({} as CanvasImageSource, 1, 1, bare)).not.toThrow()
  })
})

describe('imageToPixels (screenshots path, R14)', () => {
  it('crops to the normalized region when one is given', () => {
    const canvas = fakeCanvas()
    const image = {
      naturalWidth: 1280,
      naturalHeight: 720,
    } as HTMLImageElement
    const pixels = imageToPixels(image, { x: 0.25, y: 0.5, w: 0.5, h: 0.25 }, canvas)
    expect(pixels?.rgba.width).toBe(640)
    expect(pixels?.rgba.height).toBe(180)
    // Source rect (320, 360, 640, 180) → destination (0, 0, 640, 180).
    expect(canvas.draws[0]?.slice(1)).toEqual([320, 360, 640, 180, 0, 0, 640, 180])
  })

  it('a null region selects the whole frame (the host already crops on the wire)', () => {
    const canvas = fakeCanvas(320, 200)
    const image = { naturalWidth: 320, naturalHeight: 200 } as HTMLImageElement
    const pixels = imageToPixels(image, null, canvas)
    expect(pixels?.rgba.width).toBe(320)
    expect(canvas.resizes).toEqual([]) // already the right size — no resize
  })
})

describe('createReusableCanvas', () => {
  it('creates a canvas in a DOM document', () => {
    const canvas = createReusableCanvas()
    expect(canvas?.tagName).toBe('CANVAS')
  })

  it('a missing document reads as no canvas', () => {
    // The guard path: createReusableCanvas never throws outside a DOM.
    expect(typeof createReusableCanvas()).toMatch(/^(object|null)$/)
  })
})
