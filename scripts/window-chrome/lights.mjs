/**
 * lights.mjs — the pure half of the window-chrome check
 * (scripts/check-window-chrome.mjs): reads a screenshot of the window's
 * top-left corner and finds the system traffic lights in it. No I/O of any
 * kind, so scripts/check-window-chrome.test.mjs can drive it with made-up
 * bitmaps.
 *
 * The lights' exact colours differ per macOS release (and an app accent can
 * match the yellow one), so pixels are classed by hue and each light is the
 * round blob of its class.
 */

/** Nominal diameter of a macOS traffic light in points (12–14 pt across versions). */
export const LIGHT_DIAMETER_POINTS = 14
/** How far a light blob's width and height may sit from the nominal diameter. */
const LIGHT_SIZE_WINDOW = [0.6, 1.5]
/** Width of the corner the screenshot half captures, in points (its height stays with the capture). */
export const CORNER_WIDTH_POINTS = 220

/**
 * Parses a BMP produced by `sips` into { width, height, pixel(x, y) → [r, g, b] }:
 * uncompressed 24-bit rows or 32-bit rows with BI_BITFIELDS channel masks,
 * bottom-up or top-down.
 */
export function parseBmp(buffer) {
  if (buffer.readUInt16BE(0) !== 0x424d) throw new Error('not a BMP file')
  const headerSize = buffer.readUInt32LE(14)
  const dataOffset = buffer.readUInt32LE(10)
  const width = buffer.readInt32LE(18)
  const rawHeight = buffer.readInt32LE(22)
  const bitsPerPixel = buffer.readUInt16LE(28)
  const compression = buffer.readUInt32LE(30)
  const uncompressed = compression === 0 && (bitsPerPixel === 24 || bitsPerPixel === 32)
  const bitfields = compression === 3 && bitsPerPixel === 32
  if (!uncompressed && !bitfields) {
    throw new Error(`unsupported BMP: ${bitsPerPixel} bpp, compression ${compression}`)
  }
  // Channel masks sit after the 40-byte core header when the header carries them.
  const masksAt = 14 + 40
  const hasMasks = bitfields && headerSize >= 52 && dataOffset >= masksAt + 12
  const maskOf = (channel) => (hasMasks ? buffer.readUInt32LE(masksAt + channel * 4) : [0x00ff0000, 0x0000ff00, 0x000000ff][channel])
  const channelOf = (value, mask) => {
    if (mask === 0) return 0
    let shift = 0
    while (((mask >>> shift) & 1) === 0) shift += 1
    let span = 0
    for (let rest = mask >>> shift; rest !== 0; rest >>>= 1) span += 1
    const raw = (value & mask) >>> shift
    return span === 8 ? raw : Math.round((raw * 255) / ((1 << span) - 1))
  }
  const bottomUp = rawHeight > 0
  const height = Math.abs(rawHeight)
  const bytesPerPixel = bitsPerPixel / 8
  const rowSize = Math.floor((bitsPerPixel * width + 31) / 32) * 4
  const pixel = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return null
    const row = bottomUp ? height - 1 - y : y
    const offset = dataOffset + row * rowSize + x * bytesPerPixel
    if (bitsPerPixel === 24) return [buffer[offset + 2], buffer[offset + 1], buffer[offset]]
    const value = buffer.readUInt32LE(offset)
    return [channelOf(value, maskOf(0)), channelOf(value, maskOf(1)), channelOf(value, maskOf(2))]
  }
  return { width, height, pixel }
}

/** The light a saturated pixel belongs to by hue, or null (achromatic, other hues). */
function lightClassOf(rgb) {
  const [red, green, blue] = rgb
  const max = Math.max(red, green, blue)
  const min = Math.min(red, green, blue)
  const delta = max - min
  if (delta < 70) return null
  let hue
  if (max === red) hue = ((green - blue) / delta) % 6
  else if (max === green) hue = (blue - red) / delta + 2
  else hue = (red - green) / delta + 4
  hue *= 60
  if (hue < 0) hue += 360
  if (hue < 22 || hue >= 330) return 'close'
  if (hue >= 25 && hue < 70) return 'minimise'
  if (hue >= 80 && hue < 170) return 'zoom'
  return null
}

/**
 * Finds the three traffic lights in a bitmap. The exact colours differ per
 * macOS release (and an app accent can match the yellow), so pixels are
 * classed by hue and each light is the round blob of its class: the connected
 * component whose width and height sit nearest the nominal diameter. Returns
 * the chosen boxes and their union in pixels; the union is null when a light
 * is missing or no blob of its class is light-sized.
 */
export function findTrafficLights(bitmap, pixelsPerPoint) {
  const names = LIGHT_NAMES
  const classes = new Map()
  for (let y = 0; y < bitmap.height; y += 1) {
    for (let x = 0; x < bitmap.width; x += 1) {
      const name = lightClassOf(bitmap.pixel(x, y))
      if (name === null) continue
      if (!classes.has(name)) classes.set(name, [])
      classes.get(name).push([x, y])
    }
  }
  const diameter = LIGHT_DIAMETER_POINTS * pixelsPerPoint
  const boxes = []
  for (const name of names) {
    const pixels = classes.get(name) ?? []
    const components = connectedComponents(pixels)
    let best = null
    for (const component of components) {
      const width = component.maxX - component.minX + 1
      const height = component.maxY - component.minY + 1
      const sized = (value) => value >= diameter * LIGHT_SIZE_WINDOW[0] && value <= diameter * LIGHT_SIZE_WINDOW[1]
      if (!sized(width) || !sized(height)) continue
      const score = Math.abs(width - diameter) + Math.abs(height - diameter)
      if (best === null || score < best.score) best = { score, box: [component.minX, component.minY, component.maxX, component.maxY], count: component.count }
    }
    if (best !== null) boxes.push({ name, count: best.count, box: best.box })
  }
  if (boxes.length !== names.length) return { boxes, union: null }
  const union = [
    Math.min(...boxes.map((entry) => entry.box[0])),
    Math.min(...boxes.map((entry) => entry.box[1])),
    Math.max(...boxes.map((entry) => entry.box[2])),
    Math.max(...boxes.map((entry) => entry.box[3])),
  ]
  return { boxes, union }
}

const LIGHT_NAMES = ['close', 'minimise', 'zoom']

/** Groups pixels (given as [x, y]) into 8-connected components with bounding boxes. */
function connectedComponents(pixels) {
  const remaining = new Set(pixels.map(([x, y]) => y * 100000 + x))
  const components = []
  for (const key of remaining) {
    if (!remaining.has(key)) continue
    const startX = key % 100000
    const startY = Math.trunc(key / 100000)
    const queue = [[startX, startY]]
    remaining.delete(key)
    const component = { minX: startX, minY: startY, maxX: startX, maxY: startY, count: 0 }
    while (queue.length > 0) {
      const [x, y] = queue.pop()
      component.count += 1
      component.minX = Math.min(component.minX, x)
      component.minY = Math.min(component.minY, y)
      component.maxX = Math.max(component.maxX, x)
      component.maxY = Math.max(component.maxY, y)
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue
          const neighbour = (y + dy) * 100000 + (x + dx)
          if (!remaining.has(neighbour)) continue
          remaining.delete(neighbour)
          queue.push([x + dx, y + dy])
        }
      }
    }
    components.push(component)
  }
  return components
}

/** Converts a pixel box of a corner screenshot into a CSS-px box inside the window. */
export function lightsBoxInCss(union, bitmapWidth, screen, innerWidth) {
  // screen points per pixel, then CSS px per point (a window zoom factor scales CSS px up).
  const cssPerPixel = (CORNER_WIDTH_POINTS / bitmapWidth) * (innerWidth / screen.width)
  const round = (value) => Math.round(value * 10) / 10
  return {
    x: round(union[0] * cssPerPixel),
    y: round(union[1] * cssPerPixel),
    width: round((union[2] + 1 - union[0]) * cssPerPixel),
    height: round((union[3] + 1 - union[1]) * cssPerPixel),
  }
}
