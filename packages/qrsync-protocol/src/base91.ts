/**
 * base91 text encoding of the FYQ3 wire protocol (specs/qrsync 线协议
 * base91): 91^5 ≥ 2^32, so every 4 payload bytes become 5 characters,
 * least-significant digit first; remainders of 1/2/3 bytes become 2/3/4
 * characters. The alphabet excludes `|` (frame separator), `"` and `\`
 * (JSON escaping) and space (whitespace trimming). A character count with
 * `% 5 === 1` is non-canonical and unrepresentable.
 */

/** The 91 characters in digit order (index = digit value). */
export const BASE91_ALPHABET =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%&'()*+,-./:;<=>?@[]^_`{}~"

/** Digit value of each alphabet character. */
const DIGIT_OF = new Map<string, number>()
for (let i = 0; i < BASE91_ALPHABET.length; i += 1) DIGIT_OF.set(BASE91_ALPHABET[i] ?? '', i)

/** Tail characters emitted for a remainder of 1/2/3 bytes. */
const TAIL_CHARS: Record<number, number> = { 1: 2, 2: 3, 3: 4 }

/** Byte count a canonical encoding of `charCount` characters decodes to; −1 when non-canonical. */
export function byteLengthOf(charCount: number): number {
  if (!Number.isInteger(charCount) || charCount < 0) return -1
  const full = Math.floor(charCount / 5)
  const rest = charCount % 5
  if (rest === 1) return -1
  return 4 * full + (rest === 0 ? 0 : rest - 1)
}

/** Encode the bytes into canonical base91 text. */
export function base91Encode(bytes: Uint8Array): string {
  let out = ''
  const full = Math.floor(bytes.length / 4)
  for (let group = 0; group < full; group += 1) {
    const o = group * 4
    // Little-endian 32-bit integer; `<< 24` may wrap to a negative int32.
    const v = ((bytes[o] ?? 0) | ((bytes[o + 1] ?? 0) << 8) | ((bytes[o + 2] ?? 0) << 16) | ((bytes[o + 3] ?? 0) << 24)) >>> 0
    // Values stay below 2^32, so double division is exact.
    let rest = v
    for (let digit = 0; digit < 5; digit += 1) {
      out += BASE91_ALPHABET[rest % 91]
      rest = Math.floor(rest / 91)
    }
  }
  const rest = bytes.length % 4
  if (rest !== 0) {
    const o = full * 4
    let v = 0
    for (let i = 0; i < rest; i += 1) v += (bytes[o + i] ?? 0) * 256 ** i
    const chars = TAIL_CHARS[rest] ?? 0
    for (let digit = 0; digit < chars; digit += 1) {
      out += BASE91_ALPHABET[v % 91]
      v = Math.floor(v / 91)
    }
  }
  return out
}

/**
 * Decode canonical base91 text; `null` for a non-canonical length, an
 * unknown character, or a non-string — the hot receive path never throws.
 * Hostile digit combinations at or above 2^32 still decode deterministically
 * (division, not bit-shifts, for the high bytes); downstream CRC/SHA catches
 * the wrong data.
 */
export function base91Decode(text: string): Uint8Array | null {
  if (typeof text !== 'string') return null
  const byteLength = byteLengthOf(text.length)
  if (byteLength < 0) return null
  const out = new Uint8Array(byteLength)
  let outIndex = 0
  let charIndex = 0
  const full = Math.floor(text.length / 5)
  for (let group = 0; group < full; group += 1) {
    // Least-significant digit first: v = c0 + c1·91 + c2·91² + c3·91³ + c4·91⁴.
    let v = 0
    let scale = 1
    for (let digit = 0; digit < 5; digit += 1) {
      const value = DIGIT_OF.get(text[charIndex] ?? '')
      if (value === undefined) return null
      v += value * scale
      scale *= 91
      charIndex += 1
    }
    // All values stay below 91^5 ≈ 2^32.6, exact in IEEE doubles; division
    // keeps hostile ≥ 2^32 digit combos deterministic (Java long semantics).
    out[outIndex] = v % 256
    out[outIndex + 1] = Math.floor(v / 256) % 256
    out[outIndex + 2] = Math.floor(v / 65536) % 256
    out[outIndex + 3] = Math.floor(v / 16777216) % 256
    outIndex += 4
  }
  const rest = text.length % 5
  if (rest !== 0) {
    let v = 0
    let scale = 1
    for (let digit = 0; digit < rest; digit += 1) {
      const value = DIGIT_OF.get(text[charIndex] ?? '')
      if (value === undefined) return null
      v += value * scale
      scale *= 91
      charIndex += 1
    }
    for (let byte = 0; byte < rest - 1; byte += 1) {
      out[outIndex] = v % 256
      v = Math.floor(v / 256)
      outIndex += 1
    }
  }
  return out
}
