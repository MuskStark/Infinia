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

/** Probes once: null when the API or the qr_code format is missing (R14). */
export function probeBarcodeDetector(): Promise<NativeDetector | null> {
  probe ??= (async () => {
    const global = detectorGlobal()
    if (global === null) return null
    try {
      if (global.getSupportedFormats !== undefined) {
        const formats = await global.getSupportedFormats()
        if (!formats.includes('qr_code')) return null
      }
      const detector = new global({ formats: ['qr_code'] })
      // A shape the browser claims but cannot answer still reads as missing.
      await detector.detect(new Uint8ClampedArray(0))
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
