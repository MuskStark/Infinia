import { afterEach, describe, expect, it, vi } from 'vitest'
import { probeBarcodeDetector, resetBarcodeDetectorProbe } from './detector.js'

/** The native BarcodeDetector probe (specs/qrsync R14): it must fire its one
 *  `detect` at a legitimate 1×1 image — an empty byte array is not a valid
 *  ImageBitmapSource and throws on macOS Chromium, permanently disabling the
 *  fast native detector. */

interface ProbeRecorder {
  detect: (source: unknown) => Promise<{ rawValue: string }[]>
  sources: unknown[]
}

function stubDetector(options: { formats?: string[]; detectThrows?: boolean } = {}): ProbeRecorder {
  const sources: unknown[] = []
  const detect = vi.fn(async (source: unknown): Promise<{ rawValue: string }[]> => {
    sources.push(source)
    if (options.detectThrows === true) throw new Error('unsupported source')
    return []
  })
  class FakeBarcodeDetector {
    detect(source: unknown): Promise<{ rawValue: string }[]> {
      return detect(source)
    }
    static getSupportedFormats(): Promise<string[]> {
      return Promise.resolve(options.formats ?? ['qr_code'])
    }
  }
  vi.stubGlobal('BarcodeDetector', FakeBarcodeDetector)
  return { detect, sources }
}

afterEach(() => {
  resetBarcodeDetectorProbe()
  vi.unstubAllGlobals()
})

describe('probeBarcodeDetector (R14)', () => {
  it('probes with a legitimate 1×1 image, not an empty byte array', async () => {
    const recorder = stubDetector()
    await expect(probeBarcodeDetector()).resolves.not.toBeNull()
    expect(recorder.sources).toHaveLength(1)
    const source = recorder.sources[0] as { width?: number; height?: number; data?: Uint8ClampedArray }
    expect(source.width).toBe(1)
    expect(source.height).toBe(1)
    // The old probe handed over `new Uint8ClampedArray(0)` — a zero-length
    // byte array is never a valid source.
    expect(source.data?.length ?? 4).toBe(4)
  })

  it('falls back to a 1×1 canvas when no ImageData constructor exists', async () => {
    const recorder = stubDetector()
    vi.stubGlobal('ImageData', undefined)
    await expect(probeBarcodeDetector()).resolves.not.toBeNull()
    const source = recorder.sources[0] as { width?: number; height?: number; tagName?: string }
    expect(source.width).toBe(1)
    expect(source.height).toBe(1)
    expect(source.tagName).toBe('CANVAS')
  })

  it('a format list without qr_code reads as missing — detect never runs', async () => {
    const recorder = stubDetector({ formats: ['ean_13'] })
    await expect(probeBarcodeDetector()).resolves.toBeNull()
    expect(recorder.detect).not.toHaveBeenCalled()
  })

  it('a detect that throws on the probe image reads as missing', async () => {
    const recorder = stubDetector({ detectThrows: true })
    await expect(probeBarcodeDetector()).resolves.toBeNull()
  })

  it('a missing global reads as missing', async () => {
    // No BarcodeDetector stub — jsdom has none.
    await expect(probeBarcodeDetector()).resolves.toBeNull()
  })

  it('probes exactly once per page', async () => {
    const recorder = stubDetector()
    await probeBarcodeDetector()
    await probeBarcodeDetector()
    await probeBarcodeDetector()
    expect(recorder.detect).toHaveBeenCalledTimes(1)
  })
})
