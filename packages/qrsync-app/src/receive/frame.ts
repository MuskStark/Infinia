import type { RgbaImage } from './decode.js'
import type { Region } from '../types.js'
import { pixelRectOf } from './region.js'

/** Frame capture plumbing (specs/qrsync R11/R14): the answered frame (a data
 *  URL or raw JPEG bytes) decoded into RGBA pixels off the main thread where
 *  the platform allows, one reusable canvas for the pixel reads, and the
 *  preview URL for the <img>. These need a real browser (decode, canvas); the
 *  UI tests stub them. */

/** Loads an image URL (a data URL); null on decode failure. */
export function imageFromUrl(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => resolve(null)
    image.src = url
  })
}

/** A File's data URL; null when the reader fails. */
export function fileToDataUrl(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null)
    reader.onerror = () => resolve(null)
    reader.readAsDataURL(file)
  })
}

/** The pixels a frame decodes from, plus the canvas it came from (the native
 *  BarcodeDetector accepts a canvas as its ImageBitmapSource). */
export interface FramePixels {
  readonly rgba: RgbaImage
  readonly source: HTMLCanvasElement
}

/** The one off-screen canvas a decode loop reads through (R14 revision:
 *  reused across ticks, resized only when the frame dimensions change —
 *  creating a canvas per tick churned the compositor). null in environments
 *  without a DOM. */
export function createReusableCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null
  try {
    return document.createElement('canvas')
  } catch {
    return null
  }
}

/**
 * Draws the whole `source` (an ImageBitmap or Image — the host already
 * cropped a requested region, so there is no second crop here) into the
 * reusable canvas and reads the pixels back. `willReadFrequently` stays on
 * (R14): the canvas exists for its getImageData.
 */
export function pixelsFromSource(
  source: CanvasImageSource,
  width: number,
  height: number,
  canvas: HTMLCanvasElement | null,
): FramePixels | null {
  if (canvas === null || width <= 0 || height <= 0) return null
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (context === null) return null
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  context.drawImage(source, 0, 0, width, height)
  const pixels = context.getImageData(0, 0, width, height)
  return { rgba: { width, height, data: pixels.data }, source: canvas }
}

/** An <img> element's pixels, optionally cropped to the normalized region —
 *  the screenshots path only; the screen loop's frames arrive already cropped
 *  by the host and decode whole via decodeFrame. */
export function imageToPixels(
  image: HTMLImageElement,
  region: Region | null,
  canvas: HTMLCanvasElement | null,
): FramePixels | null {
  const width = image.naturalWidth
  const height = image.naturalHeight
  if (canvas === null || width === 0 || height === 0) return null
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (context === null) return null
  const rect = pixelRectOf(region, width, height)
  if (canvas.width !== rect.w) canvas.width = rect.w
  if (canvas.height !== rect.h) canvas.height = rect.h
  context.drawImage(image, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h)
  const pixels = context.getImageData(0, 0, rect.w, rect.h)
  return { rgba: { width: rect.w, height: rect.h, data: pixels.data }, source: canvas }
}

/** JPEG bytes as a data URL — the only image scheme the host's CSP admits
 *  (`img-src data:`; a blob: object URL is refused and the preview breaks).
 *  Base64 goes through 32 KiB chunks so the argument limit is never met. */
export function jpegDataUrl(bytes: Uint8Array): string {
  let binary = ''
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000))
  }
  return `data:image/jpeg;base64,${btoa(binary)}`
}

/** The bytes of a base64 data URL; null for anything else. */
function dataUrlBytes(url: string): Uint8Array | null {
  const comma = url.indexOf(',')
  if (!url.startsWith('data:') || comma < 0) return null
  try {
    const binary = atob(url.slice(comma + 1))
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    return bytes
  } catch {
    return null
  }
}

/** The answered JPEG as a Blob — bytes go in directly, a data URL is decoded
 *  in place (no fetch: the host's CSP may carry `connect-src 'none'`). */
function jpegBlob(jpeg: string | Uint8Array): Blob | null {
  const bytes = typeof jpeg === 'string' ? dataUrlBytes(jpeg) : jpeg
  return bytes === null ? null : new Blob([bytes as BlobPart], { type: 'image/jpeg' })
}

/** `createImageBitmap(Blob)` decodes the JPEG asynchronously off the main
 *  thread (R14 revision); null when the platform lacks it (jsdom, old Safari)
 *  or refuses this blob. */
async function decodeBitmap(jpeg: string | Uint8Array): Promise<ImageBitmap | null> {
  if (typeof globalThis.createImageBitmap !== 'function') return null
  const blob = jpegBlob(jpeg)
  if (blob === null) return null
  try {
    return await createImageBitmap(blob)
  } catch {
    return null
  }
}

/**
 * Decodes one answered frame into pixels. Primary path: `createImageBitmap`
 * (off the main thread — the Image element's synchronous decode on a 20 fps
 * feed was a main-thread stall). Fallback when it is unavailable: the old
 * Image path on the data URL (bytes become one).
 */
export async function decodeFrame(jpeg: string | Uint8Array, canvas: HTMLCanvasElement | null): Promise<FramePixels | null> {
  const bitmap = await decodeBitmap(jpeg)
  if (bitmap !== null) {
    try {
      return pixelsFromSource(bitmap, bitmap.width, bitmap.height, canvas)
    } finally {
      bitmap.close()
    }
  }
  const url = typeof jpeg === 'string' ? jpeg : jpegDataUrl(jpeg)
  const image = await imageFromUrl(url)
  if (image === null) return null
  return pixelsFromSource(image, image.naturalWidth, image.naturalHeight, canvas)
}

/** Paints one decoded frame onto the preview canvas. The pixels are already
 *  in memory (the decode read them), so this is a plain blit: no second JPEG
 *  decode, no data URL through an <img> (the host's CSP admits `data:` only).
 *  The decode canvas is reused next tick, hence the copy. */
export function drawPreview(source: CanvasImageSource, width: number, height: number, preview: HTMLCanvasElement | null): void {
  if (preview === null) return
  const context = preview.getContext('2d')
  if (context === null) return
  if (preview.width !== width) preview.width = width
  if (preview.height !== height) preview.height = height
  context.drawImage(source, 0, 0, width, height)
}
