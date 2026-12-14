import sharp from 'sharp'
import type { ComputerImage } from '@infinia/v2-protocol'

/**
 * The screenshot ladder (specs/computer R11): downscale the runtime's PNG to
 * a long side of 1280 px and JPEG-encode it; while the base64 stays over
 * 512 KiB keep stepping the long side down (1024, then 768, quality 70);
 * still over at 768 → no image (the tool reports `imageOmitted`). Nothing is
 * ever written to disk.
 */

/** One rung's result: the encoded frame and its real pixel size. */
export interface LadderFrame {
  width: number
  height: number
  base64: string
}

const LADDER_WIDTHS = [1280, 1024, 768]
const BASE64_LIMIT_CHARS = 512 * 1024

/**
 * The pure ladder: calls `step` once per rung, longest side first, and
 * returns the first frame whose base64 fits the cap — or `undefined`. The
 * `step` callback reports the frame's real pixel size (the resize keeps the
 * aspect ratio and never enlarges).
 */
export async function runScreenshotLadder(step: (width: number) => Promise<LadderFrame>): Promise<ComputerImage | undefined> {
  for (const width of LADDER_WIDTHS) {
    const frame = await step(width)
    if (frame.base64.length <= BASE64_LIMIT_CHARS) {
      return { mediaType: 'image/jpeg', width: frame.width, height: frame.height, contentBase64: frame.base64 }
    }
  }
  return undefined
}

/** The default encoder: the sharp ladder over the runtime's PNG bytes. */
export function createScreenshotEncoder(): (png: Uint8Array) => Promise<ComputerImage | undefined> {
  return (png: Uint8Array) =>
    runScreenshotLadder(async (width) => {
      const { data, info } = await sharp(Buffer.from(png))
        .rotate()
        .resize({ width, height: width, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 70 })
        .toBuffer({ resolveWithObject: true })
      return { width: info.width, height: info.height, base64: data.toString('base64') }
    })
}
