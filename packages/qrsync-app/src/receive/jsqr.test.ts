import { describe, expect, it } from 'vitest'
import { paintSingle } from '../send/painter.js'
import { decodeCascade } from './decode.js'
import { decodeWithJsqr } from './jsqr.js'

/** The whole decode path in one round trip: a frame text painted by the same
 *  painter the player uses comes back through the jsQR cascade (R14). */
describe('decodeWithJsqr round trip (R14)', () => {
  it('reads back a painted QR frame', () => {
    const text = 'FYQ3|M|0a1b2c3d4e5f|none|5|9|1|300|acdd63aafe8963aaacdd63aafe8963aaacdd63aafe8963aaacdd63aafe8963aa|aGVsbG8='
    const painted = paintSingle(text, 'M', 600)
    const found = decodeCascade({ width: painted.width, height: painted.height, data: painted.pixels }, decodeWithJsqr)
    expect(found).toBe(text)
  })

  it('answers null for a plain image with no QR at all', () => {
    const pixels = new Uint8ClampedArray(300 * 300 * 4).fill(255)
    const found = decodeCascade({ width: 300, height: 300, data: pixels }, decodeWithJsqr)
    expect(found).toBeNull()
  })
})
