/** The native BarcodeDetector probe (specs/qrsync R14; digest §7): preferred
 *  over jsQR when the Shape Detection API exists and speaks qr_code, probed
 *  exactly once per page. The global is not in the DOM lib, so it enters
 *  through a structural type. */

export interface NativeDetection {
  readonly rawValue: string
}

export interface NativeDetector {
  detect(source: unknown): Promise<NativeDetection[]>
}

interface BarcodeDetectorGlobal {
  new (options?: { formats?: string[] }): NativeDetector
  getSupportedFormats?(): Promise<string[]>
}

function detectorGlobal(): BarcodeDetectorGlobal | null {
  const candidate = (globalThis as { BarcodeDetector?: BarcodeDetectorGlobal }).BarcodeDetector
  return typeof candidate === 'function' ? candidate : null
}

let probe: Promise<NativeDetector | null> | null = null

/**
 * A legitimate 1×1 ImageBitmapSource for the probe: an `ImageData` where the
 * platform has one (browsers and jsdom), else a 1×1 canvas. An empty byte
 * array is NOT a valid ImageBitmapSource — macOS Chromium throws on it, and
 * the catch below then disabled the fast native detector permanently.
 */
function probeSource(): ImageData | HTMLCanvasElement | null {
  const imageData = (globalThis as { ImageData?: new (width: number, height: number) => ImageData }).ImageData
  if (typeof imageData === 'function') {
    try {
      return new imageData(1, 1)
    } catch {
      // fall through to the canvas
    }
  }
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    try {
      const canvas = document.createElement('canvas')
      canvas.width = 1
      canvas.height = 1
      return canvas
    } catch {
      // no ImageData and no canvas — the probe cannot run safely
    }
  }
  return null
}

/** Probes once: null when the API, the qr_code format, or a legitimate probe
 *  image is missing (R14). */
export function probeBarcodeDetector(): Promise<NativeDetector | null> {
  probe ??= (async () => {
    const global = detectorGlobal()
    if (global === null) return null
    const source = probeSource()
    if (source === null) return null
    try {
      if (global.getSupportedFormats !== undefined) {
        const formats = await global.getSupportedFormats()
        if (!formats.includes('qr_code')) return null
      }
      const detector = new global({ formats: ['qr_code'] })
      // A shape the browser claims but cannot answer still reads as missing.
      await detector.detect(source)
      return detector
    } catch {
      return null
    }
  })()
  return probe
}

/** Test seam: forgets the memoized probe. */
export function resetBarcodeDetectorProbe(): void {
  probe = null
}
