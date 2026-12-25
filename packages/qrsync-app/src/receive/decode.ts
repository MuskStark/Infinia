/** Decode helpers (specs/qrsync R14; digest §7): the content-hash skip, the
 *  image operations the jsQR cascade needs, and the cascade itself. All image
 *  math is pure RGBA work on plain typed arrays, so jsdom tests need no canvas;
 *  the decoder functions are injected. */

export interface GrayImage {
  readonly width: number
  readonly height: number
  readonly data: Uint8ClampedArray
}

export interface RgbaImage {
  readonly width: number
  readonly height: number
  readonly data: Uint8ClampedArray
}

/** One decoded QR payload — the cascade hands each stage the RGBA image and
 *  returns the text it found (jsQR consumes RGBA; grayscale stages expand back). */
export type DecodeFunction = (image: RgbaImage) => string | null

// ---------------------------------------------------------------------------
// Content-hash skip (digest §7): a dual FNV-1a over ≤ 4096 sampled pixels.
// ---------------------------------------------------------------------------

const SAMPLE_PIXELS = 4096

export function sampledHash(image: RgbaImage): string {
  const stride = Math.max(1, Math.floor((image.width * image.height) / SAMPLE_PIXELS))
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let index = 0; index < image.width * image.height; index += stride) {
    const base = index * 4
    const r = image.data[base] ?? 0
    const g = image.data[base + 1] ?? 0
    const b = image.data[base + 2] ?? 0
    const step = (value: number, hash: number): number => {
      hash ^= value
      hash = Math.imul(hash, 0x01000193)
      return hash >>> 0
    }
    h1 = step(r, step(g, step(b, h1)))
    h2 = step(b, step(g, step(r, h2)))
  }
  return `${h1.toString(16)}-${h2.toString(16)}`
}

/** Accepts a changed frame, skips an unchanged one (recoverable: a hash collision loses one frame). */
export class DecodeCache {
  private last: string | null = null

  changed(image: RgbaImage): boolean {
    const hash = sampledHash(image)
    if (hash === this.last) return false
    this.last = hash
    return true
  }

  reset(): void {
    this.last = null
  }
}

// ---------------------------------------------------------------------------
// Pure image ops for the jsQR cascade (digest §7 painter/scanner utilities).
// ---------------------------------------------------------------------------

/** RGBA → grayscale luminance. */
export function toGray(image: RgbaImage): GrayImage {
  const data = new Uint8ClampedArray(image.width * image.height)
  for (let index = 0; index < data.length; index += 1) {
    const base = index * 4
    const r = image.data[base] ?? 0
    const g = image.data[base + 1] ?? 0
    const b = image.data[base + 2] ?? 0
    data[index] = (r * 299 + g * 587 + b * 114) / 1000
  }
  return { width: image.width, height: image.height, data }
}

/** Extracts the exact sub-rectangle. */
export function cropImage(image: RgbaImage, x: number, y: number, w: number, h: number): RgbaImage {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let row = 0; row < h; row += 1) {
    const source = ((y + row) * image.width + x) * 4
    data.set(image.data.subarray(source, source + w * 4), row * w * 4)
  }
  return { width: w, height: h, data }
}

/** 0.5× downsample by averaging the 2×2 block (digest §7 downscale). */
export function downsampleHalf(image: RgbaImage): RgbaImage {
  const width = Math.max(1, Math.floor(image.width / 2))
  const height = Math.max(1, Math.floor(image.height / 2))
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      for (let channel = 0; channel < 4; channel += 1) {
        const sum =
          (image.data[((y * 2) * image.width + x * 2) * 4 + channel] ?? 0) +
          (image.data[((y * 2) * image.width + x * 2 + 1) * 4 + channel] ?? 0) +
          (image.data[((y * 2 + 1) * image.width + x * 2) * 4 + channel] ?? 0) +
          (image.data[((y * 2 + 1) * image.width + x * 2 + 1) * 4 + channel] ?? 0)
        data[(y * width + x) * 4 + channel] = sum / 4
      }
    }
  }
  return { width, height, data }
}

/** Flips every RGB channel, preserving alpha (digest §7 invert). */
export function invertImage(image: RgbaImage): RgbaImage {
  const data = new Uint8ClampedArray(image.data)
  for (let index = 0; index < widthOf(image); index += 1) {
    data[index * 4] = 255 - (image.data[index * 4] ?? 0)
    data[index * 4 + 1] = 255 - (image.data[index * 4 + 1] ?? 0)
    data[index * 4 + 2] = 255 - (image.data[index * 4 + 2] ?? 0)
  }
  return { width: image.width, height: image.height, data }
}

function widthOf(image: RgbaImage): number {
  return image.width * image.height
}

/** Splits one channel value into all three RGB planes of its grayscale image. */
export function channelSplit(image: RgbaImage, channel: 0 | 1 | 2): GrayImage {
  const data = new Uint8ClampedArray(image.width * image.height)
  for (let index = 0; index < data.length; index += 1) {
    data[index] = image.data[index * 4 + channel] ?? 0
  }
  return { width: image.width, height: image.height, data }
}

/** Expands a grayscale image back into RGBA (r = g = b = gray) for the decoders. */
export function grayToRgba(gray: GrayImage): RgbaImage {
  const data = new Uint8ClampedArray(gray.width * gray.height * 4)
  for (let index = 0; index < gray.data.length; index += 1) {
    const value = gray.data[index] ?? 0
    data[index * 4] = value
    data[index * 4 + 1] = value
    data[index * 4 + 2] = value
    data[index * 4 + 3] = 255
  }
  return { width: gray.width, height: gray.height, data }
}

/** The 2×2 quadrants of the frame; the cascade only uses them at ≥ 400 px. */
export function quadrants(image: RgbaImage): [RgbaImage, RgbaImage, RgbaImage, RgbaImage] {
  const w = Math.floor(image.width / 2)
  const h = Math.floor(image.height / 2)
  return [
    cropImage(image, 0, 0, w, h),
    cropImage(image, image.width - w, 0, w, h),
    cropImage(image, 0, image.height - h, w, h),
    cropImage(image, image.width - w, image.height - h, w, h),
  ]
}

// ---------------------------------------------------------------------------
// Adjacent-duplicate dedupe (digest §7): A→B→A alternation survives.
// ---------------------------------------------------------------------------

export class Dedupe {
  private last: string | null = null

  accept(text: string): boolean {
    if (text === this.last) return false
    this.last = text
    return true
  }

  reset(): void {
    this.last = null
  }
}

// ---------------------------------------------------------------------------
// Frame traits (R14, revision 2026-12-22): the conditional cascade stages
// (RGB channel split, inverted pass) are gated on cheap sampled statistics —
// the same ≤ 4096-pixel sampling the content hash uses, so the gate costs a
// fraction of a millisecond even on a 1280×800 frame.
// ---------------------------------------------------------------------------

/** Mean channel spread (`max(r,g,b) − min(r,g,b)`) at or above this reads
 *  "colourful". 24 sits well above anything grayscale (spread 0 by
 *  definition, incl. QR frames) and well below real UI screenshots, whose
 *  sampled spread is typically ≥ 40 — only frames where colour separation
 *  can actually help pay for the three extra decodes. */
const COLOURFUL_SPREAD = 24

/** Mean sampled luminance at or below this reads "dark". ≈ 38 % of full
 *  scale: a white-module-on-black (inverted) QR frame lands far below it,
 *  ordinary light UIs land above 150 — so the inverted pass runs only when
 *  an inverted code is actually plausible. */
const DARK_LUMA = 96

export interface FrameTraits {
  readonly colourful: boolean
  readonly dark: boolean
}

/** Samples ≤ 4096 pixels once and classifies the frame for the cascade. */
export function sampleTraits(image: RgbaImage): FrameTraits {
  const stride = Math.max(1, Math.floor((image.width * image.height) / SAMPLE_PIXELS))
  let samples = 0
  let spreadSum = 0
  let lumaSum = 0
  for (let index = 0; index < image.width * image.height; index += stride) {
    const base = index * 4
    const r = image.data[base] ?? 0
    const g = image.data[base + 1] ?? 0
    const b = image.data[base + 2] ?? 0
    spreadSum += Math.max(r, g, b) - Math.min(r, g, b)
    lumaSum += (r * 299 + g * 587 + b * 114) / 1000
    samples += 1
  }
  if (samples === 0) return { colourful: false, dark: false }
  return {
    colourful: spreadSum / samples >= COLOURFUL_SPREAD,
    dark: lumaSum / samples <= DARK_LUMA,
  }
}

// ---------------------------------------------------------------------------
// The cascade (R14, revision 2026-12-22): 0.5× half-sample → full frame →
// 2×2 quadrants (≥ 400 px) → RGB channel split (colourful only) → inverted
// (dark only). Cheap stages first — the half-sample carries 4× fewer pixels
// and hits 5–20× earlier on the same content. The inverted pass stays
// explicit, `inversionAttempts` remains 'dontInvert'. A per-tick budget of
// 150 ms drops the remaining stages (E16b): the frame reads as unrecognized
// and the next tick retries, instead of the main thread stalling for seconds
// on a noisy frame.
// ---------------------------------------------------------------------------

const QUADRANT_MIN_PX = 400

/** The cumulative decode budget for one tick, in milliseconds (E16b). */
export const CASCADE_BUDGET_MS = 150

/** Injectable monotonic-ish clock; `performance.now()` in the browser. */
export type NowFunction = () => number

function defaultNow(): number {
  return performance.now()
}

/** Runs the jsQR cascade over one RGBA frame with the given decode function.
 *  `now` is injectable so the budget is testable (E16b). */
export function decodeCascade(image: RgbaImage, decode: DecodeFunction, now: NowFunction = defaultNow): string | null {
  let spent = 0
  let traits: FrameTraits | null = null
  const frameTraits = (): FrameTraits => {
    traits ??= sampleTraits(image)
    return traits
  }
  const attempt = (stage: () => string | null): string | null => {
    const startedAt = now()
    try {
      return stage()
    } finally {
      spent += now() - startedAt
    }
  }

  const half = attempt(() => decode(downsampleHalf(image)))
  if (half !== null) return half
  const direct = attempt(() => decode(image))
  if (direct !== null) return direct
  if (spent >= CASCADE_BUDGET_MS) return null
  if (image.width >= QUADRANT_MIN_PX && image.height >= QUADRANT_MIN_PX) {
    for (const quadrant of quadrants(image)) {
      const found = attempt(() => decode(quadrant))
      if (found !== null) return found
      if (spent >= CASCADE_BUDGET_MS) return null
    }
  }
  if (frameTraits().colourful) {
    for (const channel of [0, 1, 2] as const) {
      const found = attempt(() => decode(grayToRgba(channelSplit(image, channel))))
      if (found !== null) return found
      if (spent >= CASCADE_BUDGET_MS) return null
    }
  }
  if (frameTraits().dark) {
    return attempt(() => decode(invertImage(image)))
  }
  return null
}
