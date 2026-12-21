import * as jsqrModule from 'jsqr'
import type { RgbaImage } from './decode.js'

/** The jsQR entry (specs/qrsync 依赖): the package ships a UMD bundle whose
 *  default export enters through the namespace object — one wrapper keeps the
 *  interop in one place, and `inversionAttempts` stays 'dontInvert' because
 *  the cascade's inverted pass is explicit (R14). jsQR consumes RGBA. */

type JsQrFunction = (
  data: Uint8ClampedArray,
  width: number,
  height: number,
  options?: { inversionAttempts?: 'dontInvert' | 'onlyInvert' | 'attemptBoth' | 'invertFirst' },
) => { data: string } | null

const jsqr = (((jsqrModule as unknown as { default?: JsQrFunction }).default ??
  (jsqrModule as unknown as JsQrFunction)) as JsQrFunction)

/** Decodes one RGBA image; null when there is no QR code in it. */
export function decodeWithJsqr(image: RgbaImage): string | null {
  const found = jsqr(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' })
  return found === null ? null : found.data
}
