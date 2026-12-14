/**
 * File-name construction (specs/excel/SPEC.md R4/R5, card R6.2a): segment
 * sanitising, the `{prefix_}{body}.xlsx` pattern, the source base name and
 * the 200-byte whole-name cap with the middle segment cut by code points.
 */

const FORBIDDEN_NAME_CHARS = /[<>:"/\\|?*\u0000-\u001F\u007F-\u009F]/g

const encoder = new TextEncoder()

function utf8ByteLength(text: string): number {
  return encoder.encode(text).byteLength
}

/** Drop the last code point of a string. */
function dropLastCodePoint(text: string): string {
  const points = Array.from(text)
  return points.slice(0, points.length - 1).join('')
}

/**
 * Sanitise one file-name segment (R5): replace `< > : " / \ | ? *` and
 * C0/C1 control characters with `_`, then trim leading and trailing spaces
 * and dots, cut to `limit`, and fall back to `_` when empty — the result
 * never starts or ends with a dot or space.
 */
export function sanitiseSegment(input: string, limit: number): string {
  let out = input.replace(FORBIDDEN_NAME_CHARS, '_')
  out = out.replace(/^[. ]+/, '')
  out = out.replace(/[. ]+$/, '')
  if (out.length > limit) out = out.slice(0, limit)
  return out === '' ? '_' : out
}

/** `dir/book.xlsx` → sanitised, 80-capped `book` (R4: the source base). */
export function sourceBaseName(source: string): string {
  const name = source.slice(source.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  const base = dot > 0 ? name.slice(0, dot) : name
  return sanitiseSegment(base, 80)
}

/** UTF-8 byte cap of a whole output file name (R4). */
const MAX_NAME_BYTES = 200

/**
 * `{prefix_}{body}.xlsx` (R4): an empty prefix contributes nothing; when the
 * whole name exceeds 200 UTF-8 bytes the middle segment is cut by code
 * points from its tail until it fits.
 */
export function buildFileName(prefix: string, middle: string): string {
  let segment = middle
  for (;;) {
    const body = prefix === '' ? segment : `${prefix}_${segment}`
    const name = `${body}.xlsx`
    if (utf8ByteLength(name) <= MAX_NAME_BYTES || segment === '') return name
    segment = dropLastCodePoint(segment)
  }
}

/**
 * Default output directory (R3): `<dir of source>/split/<source base>/` with
 * the base sanitised like a file-name segment; a top-level source goes to
 * `split/<base>/`.
 */
export function defaultOutputDir(source: string): string {
  const base = sourceBaseName(source)
  const slash = source.lastIndexOf('/')
  if (slash === -1) return `split/${base}/`
  return `${source.slice(0, slash)}/split/${base}/`
}
