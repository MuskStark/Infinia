import type { RgbaImage } from './decode.js'
import type { Region } from '../types.js'

/** Frame capture plumbing (specs/qrsync R14): the data-URL frame from the
 *  host, the preview <img>, and the RGBA pixel read the decoders consume.
 *  These need a real browser (Image decode, canvas); the UI tests stub them. */

/** Loads an image URL (a data URL or an object URL); null on decode failure. */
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

/** Draws an image (optionally cropped to the normalized region) into pixels.
 *  The canvas is recreated per call — a receive loop runs at a few fps. */
export function imageToPixels(image: HTMLImageElement, region: Region | null): FramePixels | null {
  const width = image.naturalWidth
  const height = image.naturalHeight
  if (width === 0 || height === 0) return null
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (context === null) return null
  const rect =
    region === null
      ? { x: 0, y: 0, w: width, h: height }
      : {
          x: Math.round(region.x * width),
          y: Math.round(region.y * height),
          w: Math.max(1, Math.round(region.w * width)),
          h: Math.max(1, Math.round(region.h * height)),
        }
  canvas.width = rect.w
  canvas.height = rect.h
  context.drawImage(image, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h)
  const pixels = context.getImageData(0, 0, rect.w, rect.h)
  return { rgba: { width: rect.w, height: rect.h, data: pixels.data }, source: canvas }
}
