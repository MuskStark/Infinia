/**
 * Pure byte/text codecs the App's persistence layer needs (specs/qrsync R16):
 * standard base64 and UTF-8 without any environment built-in — the protocol
 * package runs in Node and in a browser bundle alike, so `Buffer` and
 * `TextEncoder` are both off limits here. The base64 here is only for
 * snapshots (chunk persistence), never for the wire frames.
 */

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** Standard base64 (with `=` padding) of the bytes. */
export function bytesToBase64(bytes: Uint8Array): string {
  let out = ''
  let i = 0
  for (; i + 3 <= bytes.length; i += 3) {
    const v = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0)
    out += BASE64_ALPHABET[(v >>> 18) & 63]
    out += BASE64_ALPHABET[(v >>> 12) & 63]
    out += BASE64_ALPHABET[(v >>> 6) & 63]
    out += BASE64_ALPHABET[v & 63]
  }
  const rest = bytes.length - i
  if (rest === 1) {
    const v = (bytes[i] ?? 0) << 16
    out += BASE64_ALPHABET[(v >>> 18) & 63]
    out += BASE64_ALPHABET[(v >>> 12) & 63]
    out += '=='
  } else if (rest === 2) {
    const v = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8)
    out += BASE64_ALPHABET[(v >>> 18) & 63]
    out += BASE64_ALPHABET[(v >>> 12) & 63]
    out += BASE64_ALPHABET[(v >>> 6) & 63]
    out += '='
  }
  return out
}

const BASE64_DIGIT = new Map<string, number>()
for (let i = 0; i < BASE64_ALPHABET.length; i += 1) BASE64_DIGIT.set(BASE64_ALPHABET[i] ?? '', i)

/** Decode standard base64; `null` for any malformed input (length, padding, alphabet). */
export function base64ToBytes(text: string): Uint8Array | null {
  if (typeof text !== 'string' || text.length % 4 !== 0) return null
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0
  const chars = text.length - padding
  const byteLength = Math.floor((text.length * 3) / 4) - padding
  const bytes = new Uint8Array(byteLength)
  let outIndex = 0
  let buffer = 0
  let bits = 0
  for (let i = 0; i < chars; i += 1) {
    const digit = BASE64_DIGIT.get(text[i] ?? '')
    if (digit === undefined) return null
    buffer = (buffer << 6) | digit
    bits += 6
    if (bits >= 8) {
      bits -= 8
      bytes[outIndex] = (buffer >>> bits) & 0xff
      outIndex += 1
    }
  }
  return bytes
}

/** UTF-8 encode a string (surrogate pairs become their 4-byte form). */
export function utf8Encode(text: string): Uint8Array {
  const out: number[] = []
  for (let i = 0; i < text.length; i += 1) {
    const code = text.codePointAt(i) ?? 0
    if (code > 0xffff) i += 1
    if (code < 0x80) out.push(code)
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 63))
    else if (code < 0x10000) out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63))
    else out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63))
  }
  return new Uint8Array(out)
}

/** Decode UTF-8 bytes to a string; invalid sequences become U+FFFD. */
export function utf8Decode(bytes: Uint8Array): string {
  let out = ''
  let i = 0
  while (i < bytes.length) {
    const b0 = bytes[i] ?? 0
    let code = 0xfffd
    let consumed = 1
    if (b0 < 0x80) {
      code = b0
    } else if (b0 >= 0xc2 && b0 <= 0xdf && i + 1 < bytes.length && (bytes[i + 1] ?? 0) >= 0x80 && (bytes[i + 1] ?? 0) < 0xc0) {
      code = ((b0 & 0x1f) << 6) | ((bytes[i + 1] ?? 0) & 63)
      consumed = 2
    } else if (b0 >= 0xe0 && b0 <= 0xef && i + 2 < bytes.length) {
      const b1 = bytes[i + 1] ?? 0
      const b2 = bytes[i + 2] ?? 0
      if (b1 >= 0x80 && b1 < 0xc0 && b2 >= 0x80 && b2 < 0xc0) {
        code = ((b0 & 0x0f) << 12) | ((b1 & 63) << 6) | (b2 & 63)
        consumed = 3
      }
    } else if (b0 >= 0xf0 && b0 <= 0xf4 && i + 3 < bytes.length) {
      const b1 = bytes[i + 1] ?? 0
      const b2 = bytes[i + 2] ?? 0
      const b3 = bytes[i + 3] ?? 0
      if (b1 >= 0x80 && b1 < 0xc0 && b2 >= 0x80 && b2 < 0xc0 && b3 >= 0x80 && b3 < 0xc0) {
        code = ((b0 & 0x07) << 18) | ((b1 & 63) << 12) | ((b2 & 63) << 6) | (b3 & 63)
        consumed = 4
      }
    }
    out += String.fromCodePoint(code)
    i += consumed
  }
  return out
}
