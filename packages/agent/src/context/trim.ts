/// <reference types="node" />

/**
 * R12 trimming (S-05): every string entering the context independently —
 * each string member of a tool `output`, and summary texts. Up to the
 * threshold T (〔2026-12-13 修订〕`trimText`'s `limitBytes`, default
 * {@link DEFAULT_TRIM_LIMIT_BYTES} = the policy's `truncateThreshold`) the
 * text passes unchanged; beyond it, head and tail survive (adjusted down to
 * code-point boundaries so no multi-byte sequence or surrogate pair is
 * split) and the middle becomes one marker line.
 */

/** R12 default threshold (settings `context.truncateThreshold` default). */
export const DEFAULT_TRIM_LIMIT_BYTES = 50_000
/** E8b: the pre-configuration fixed threshold, kept as an explicit value. */
export const TRIM_LIMIT_BYTES = 32_768

const encoder = new TextEncoder()

function utf8ByteLength(text: string): number {
  return encoder.encode(text).byteLength
}

function utf8LengthOf(codePoint: number): number {
  if (codePoint < 0x80) return 1
  if (codePoint < 0x800) return 2
  if (codePoint < 0x10000) return 3
  return 4
}

/** Code point ending at UTF-16 index `end` (exclusive), counting pairs as one. */
function codePointBefore(text: string, end: number): { codePoint: number; units: number } {
  const unit = text.charCodeAt(end - 1)
  if (unit >= 0xdc00 && unit <= 0xdfff && end >= 2) {
    const high = text.charCodeAt(end - 2)
    if (high >= 0xd800 && high <= 0xdbff) {
      return { codePoint: (high - 0xd800) * 0x400 + (unit - 0xdc00) + 0x10000, units: 2 }
    }
  }
  return { codePoint: unit, units: 1 }
}

function takeBytesFromStart(text: string, limit: number): string {
  let bytes = 0
  let index = 0
  while (index < text.length) {
    const codePoint = text.codePointAt(index)
    if (codePoint === undefined) break
    const byteLength = utf8LengthOf(codePoint)
    if (bytes + byteLength > limit) break
    bytes += byteLength
    index += codePoint >= 0x10000 ? 2 : 1
  }
  return text.slice(0, index)
}

function takeBytesFromEnd(text: string, limit: number): string {
  let bytes = 0
  let end = text.length
  while (end > 0) {
    const { codePoint, units } = codePointBefore(text, end)
    const byteLength = utf8LengthOf(codePoint)
    if (bytes + byteLength > limit) break
    bytes += byteLength
    end -= units
  }
  return text.slice(end)
}

/**
 * R12〔2026-12-13 修订〕: trim at `limitBytes` (default
 * {@link DEFAULT_TRIM_LIMIT_BYTES}); over the limit the first half and the
 * last quarter of the threshold survive, the middle becomes one marker line.
 */
export function trimText(text: string, limitBytes: number = DEFAULT_TRIM_LIMIT_BYTES): string {
  const totalBytes = utf8ByteLength(text)
  if (totalBytes <= limitBytes) return text
  const head = takeBytesFromStart(text, Math.floor(limitBytes / 2))
  const tail = takeBytesFromEnd(text, Math.floor(limitBytes / 4))
  const omitted = totalBytes - Math.floor(limitBytes / 2) - Math.floor(limitBytes / 4)
  return `${head}\n[truncated: ${omitted} bytes omitted]\n${tail}`
}
