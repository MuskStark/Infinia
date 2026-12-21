import { create as qrCreate } from 'qrcode'
import type { Ecc } from '../types.js'

/** QR painting (specs/qrsync R13; digest §2.6): pure bitmap → RGBA math, no
 *  canvas here — `paint*` functions return pixel buffers the player blits. */

/** The white quiet zone around every code, in modules. */
export const QUIET_ZONE_MODULES = 4

export interface Bitmap {
  readonly size: number
  isDark(x: number, y: number): boolean
}

/** One QR code's module bitmap; `version` forces a version (grid/colour groups share one). */
export function bitmapOf(text: string, ecc: Ecc, version?: number): Bitmap {
  const qr = qrCreate(text, {
    errorCorrectionLevel: ecc,
    ...(version === undefined ? {} : { version }),
  })
  const modules = qr.modules
  // BitMatrix.get takes (row, col) — our x is the column — and answers 1/0
  // numbers despite its boolean typings, so darkness is a truthiness test.
  return {
    size: modules.size,
    isDark: (x, y) => (modules.get(y, x) as unknown as number) !== 0,
  }
}

/** The largest version any of the group's texts needs, so all codes share one size. */
export function sharedVersion(texts: readonly string[], ecc: Ecc): number {
  let version = 1
  for (const text of texts) {
    version = Math.max(version, qrCreate(text, { errorCorrectionLevel: ecc }).version)
  }
  return version
}

export interface Painted {
  readonly width: number
  readonly height: number
  /** RGBA, row-major, length width*height*4; backed by a plain ArrayBuffer so
   *  the player can hand it straight to `new ImageData(...)`. */
  readonly pixels: Uint8ClampedArray<ArrayBuffer>
}

function blank(width: number, height: number): Uint8ClampedArray<ArrayBuffer> {
  const pixels = new Uint8ClampedArray(width * height * 4)
  for (let index = 0; index < width * height; index += 1) {
    pixels[index * 4] = 255
    pixels[index * 4 + 1] = 255
    pixels[index * 4 + 2] = 255
    pixels[index * 4 + 3] = 255
  }
  return pixels
}

/** The module scale: `max(1, floor(targetWidth / (modules + 2·margin)))` (digest §2.6). */
export function scaleOf(modules: number, targetWidth: number): number {
  return Math.max(1, Math.floor(targetWidth / (modules + QUIET_ZONE_MODULES * 2)))
}

function stampSingle(
  pixels: Uint8ClampedArray,
  width: number,
  bitmap: Bitmap,
  scale: number,
  offsetX: number,
  offsetY: number,
): void {
  const side = (bitmap.size + QUIET_ZONE_MODULES * 2) * scale
  for (let py = 0; py < side; py += 1) {
    for (let px = 0; px < side; px += 1) {
      const mx = Math.floor(px / scale) - QUIET_ZONE_MODULES
      const my = Math.floor(py / scale) - QUIET_ZONE_MODULES
      const dark = mx >= 0 && my >= 0 && mx < bitmap.size && my < bitmap.size && bitmap.isDark(mx, my)
      if (!dark) continue
      const base = ((offsetY + py) * width + offsetX + px) * 4
      pixels[base] = 0
      pixels[base + 1] = 0
      pixels[base + 2] = 0
      pixels[base + 3] = 255
    }
  }
}

/** One code centred on the stage (R13 单码). */
export function paintSingle(text: string, ecc: Ecc, targetWidth: number): Painted {
  const bitmap = bitmapOf(text, ecc)
  const scale = scaleOf(bitmap.size, targetWidth)
  const width = (bitmap.size + QUIET_ZONE_MODULES * 2) * scale
  const pixels = blank(width, width)
  stampSingle(pixels, width, bitmap, scale, 0, 0)
  return { width, height: width, pixels }
}

/** A group of codes all drawn at the same forced version (grid / colour). */
function bitmapGroup(texts: readonly string[], ecc: Ecc): Bitmap[] {
  const version = sharedVersion(texts, ecc)
  return texts.map((text) => bitmapOf(text, ecc, version))
}

function layoutGrid(bitmaps: Bitmap[], targetWidth: number): Painted {
  const gap = Math.max(8, Math.round(targetWidth * 0.01))
  const cells = bitmaps.map((bitmap) => {
    const scale = scaleOf(bitmap.size, Math.floor((targetWidth - gap) / 2))
    return { bitmap, scale, side: (bitmap.size + QUIET_ZONE_MODULES * 2) * scale }
  })
  const topRow = cells.slice(0, 2)
  const bottomRow = cells.slice(2)
  const rowWidthOf = (row: typeof cells): number =>
    row.reduce((sum, entry) => sum + entry.side, 0) + (row.length - 1) * gap
  const width = Math.max(rowWidthOf(topRow), rowWidthOf(bottomRow))
  const topHeight = Math.max(...topRow.map((cell) => cell.side))
  const height = topHeight + (bottomRow.length > 0 ? gap + Math.max(...bottomRow.map((cell) => cell.side)) : 0)
  const pixels = blank(width, height)
  cells.forEach((cell, index) => {
    const row = index < 2 ? topRow : bottomRow
    const column = index % 2
    const before = row.slice(0, column).reduce((sum, entry) => sum + entry.side, 0)
    const offsetX = Math.floor((width - rowWidthOf(row)) / 2) + before + (column > 0 ? gap : 0)
    const offsetY = row === topRow ? 0 : topHeight + gap
    stampSingle(pixels, width, cell.bitmap, cell.scale, offsetX, offsetY)
  })
  return { width, height, pixels }
}

/**
 * The 2×2 grid (R13 网格): four codes of one shared version, a white gap of
 * `max(8, round(targetWidth × 0.01))` px between cells, each code centred in
 * its cell (digest §2.6 paintGrid).
 */
export function paintGrid(texts: readonly string[], ecc: Ecc, targetWidth: number): Painted {
  return layoutGrid(bitmapGroup(texts, ecc), targetWidth)
}

/**
 * RGB 三通道 (R13, experimental): three same-version codes; per pixel each
 * channel is 0 where that channel's module is dark, else 255; pixels where no
 * channel is dark stay pure white (digest §2.6 paintColor).
 */
export function paintColor(channels: readonly [string, string, string], ecc: Ecc, targetWidth: number): Painted {
  const bitmaps = bitmapGroup(channels, ecc)
  const bitmap = bitmaps[0]!
  const scale = scaleOf(bitmap.size, targetWidth)
  const side = (bitmap.size + QUIET_ZONE_MODULES * 2) * scale
  const pixels = blank(side, side)
  const channelOffsets: readonly number[] = [0, 1, 2]
  bitmaps.forEach((channel, index) => {
    const offset = channelOffsets[index] ?? 0
    for (let py = 0; py < side; py += 1) {
      for (let px = 0; px < side; px += 1) {
        const mx = Math.floor(px / scale) - QUIET_ZONE_MODULES
        const my = Math.floor(py / scale) - QUIET_ZONE_MODULES
        const dark = mx >= 0 && my >= 0 && mx < channel.size && my < channel.size && channel.isDark(mx, my)
        if (!dark) continue
        const base = (py * side + px) * 4
        pixels[base + offset] = 0
      }
    }
  })
  return { width: side, height: side, pixels }
}
