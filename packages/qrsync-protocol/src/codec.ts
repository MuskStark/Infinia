/**
 * FYQ3 frame codec (specs/qrsync 线协议): the pipe-delimited metadata (M) and
 * data (D) frames, their exact validation (field counts, sid/enc/sha256/CRC
 * shapes, unsigned decimal fields that reject signs, base64 file-name length,
 * base91 payload alphabet, canonical lengths and caps) and their builders.
 * Any parse violation means "not a protocol frame" — `parseFrame` returns
 * `null` and the caller drops the text, exactly like a bad CRC.
 */

const MAGIC = 'FYQ3'
const META_FIELDS = 10
const DATA_FIELDS = 7

export interface MetaFrame {
  readonly type: 'meta'
  /** Exactly 12 lowercase hex characters. */
  readonly sid: string
  /** Always `none` on the wire today. */
  readonly enc: string
  /** Uncompressed size, ≥ 0. */
  readonly rawSize: number
  /** Size of the zlib stream, ≥ 1. */
  readonly deflateSize: number
  /** Chunk count, ≥ 1. */
  readonly totalChunks: number
  /** Fixed chunk size, ≥ 1. */
  readonly chunkSize: number
  /** Exactly 64 lowercase hex characters; SHA-256 of the raw bytes. */
  readonly sha256: string
  /** Standard base64 of the UTF-8 file name; length % 4 === 0 and ≤ 704. */
  readonly fileNameB64: string
}

export interface DataFrame {
  readonly type: 'data'
  readonly sid: string
  /** Unbounded unsigned decimal. */
  readonly blockIndex: number
  /** Repeats the authoritative K. */
  readonly totalChunks: number
  /** Exactly 8 lowercase hex characters. */
  readonly crc32: string
  /** Non-empty base91 payload, ≤ 2880 characters, canonical length. */
  readonly payload: string
}

export type Frame = MetaFrame | DataFrame

const SID_PATTERN = /^[0-9a-f]{12}$/
const SHA_PATTERN = /^[0-9a-f]{64}$/
const CRC_PATTERN = /^[0-9a-f]{8}$/
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/
const BASE91_PATTERN = /^[0-9A-Za-z!#$%&'()*+,\-./:;<=>?@[\]^_`{}~]+$/

const FILE_NAME_B64_MAX = 704
const PAYLOAD_MAX_CHARS = 2880

/** An unsigned decimal field: digits only, 1–15 of them, a safe integer. Signs reject. */
function parseDecimal(field: string): number | null {
  if (!/^\d{1,15}$/.test(field)) return null
  const value = Number(field)
  return Number.isSafeInteger(value) ? value : null
}

/** Unsigned decimal with a minimum (positives reject `-1` and `0` alike). */
function parseDecimalAtLeast(field: string, minimum: number): number | null {
  const value = parseDecimal(field)
  return value !== null && value >= minimum ? value : null
}

function validFileNameB64(field: string): boolean {
  return field.length % 4 === 0 && field.length <= FILE_NAME_B64_MAX && BASE64_PATTERN.test(field)
}

function validPayload(field: string): boolean {
  return field.length > 0 && field.length <= PAYLOAD_MAX_CHARS && field.length % 5 !== 1 && BASE91_PATTERN.test(field)
}

/** Build an M frame's text; throws on builder misuse (the send side's own bug). */
export function encodeMetaFrame(meta: Omit<MetaFrame, 'type'>): string {
  if (!SID_PATTERN.test(meta.sid)) throw new RangeError(`sid must be 12 lowercase hex: ${meta.sid}`)
  if (meta.enc !== 'none') throw new RangeError(`enc must be 'none': ${meta.enc}`)
  if (!Number.isSafeInteger(meta.rawSize) || meta.rawSize < 0) throw new RangeError(`rawSize must be ≥ 0`)
  if (!Number.isSafeInteger(meta.deflateSize) || meta.deflateSize < 1) throw new RangeError(`deflateSize must be ≥ 1`)
  if (!Number.isSafeInteger(meta.totalChunks) || meta.totalChunks < 1) throw new RangeError(`totalChunks must be ≥ 1`)
  if (!Number.isSafeInteger(meta.chunkSize) || meta.chunkSize < 1) throw new RangeError(`chunkSize must be ≥ 1`)
  if (!SHA_PATTERN.test(meta.sha256)) throw new RangeError(`sha256 must be 64 lowercase hex`)
  if (!validFileNameB64(meta.fileNameB64)) throw new RangeError(`fileNameB64 must be canonical base64 of at most 704 chars`)
  return [MAGIC, 'M', meta.sid, meta.enc, String(meta.rawSize), String(meta.deflateSize), String(meta.totalChunks), String(meta.chunkSize), meta.sha256, meta.fileNameB64].join('|')
}

/** Build a D frame's text; throws on builder misuse. */
export function encodeDataFrame(data: Omit<DataFrame, 'type'>): string {
  if (!SID_PATTERN.test(data.sid)) throw new RangeError(`sid must be 12 lowercase hex: ${data.sid}`)
  if (!Number.isSafeInteger(data.blockIndex) || data.blockIndex < 0) throw new RangeError(`blockIndex must be ≥ 0`)
  if (!Number.isSafeInteger(data.totalChunks) || data.totalChunks < 1) throw new RangeError(`totalChunks must be ≥ 1`)
  if (!CRC_PATTERN.test(data.crc32)) throw new RangeError(`crc32 must be 8 lowercase hex`)
  if (!validPayload(data.payload)) throw new RangeError(`payload must be non-empty canonical base91 of at most 2880 chars`)
  return [MAGIC, 'D', data.sid, String(data.blockIndex), String(data.totalChunks), data.crc32, data.payload].join('|')
}

/**
 * Parse one frame; `null` when the text is not an FYQ3 frame (wrong magic or
 * an old/new version, wrong field count, malformed field, non-canonical
 * payload length). Decoding of the base91 payload happens in the assembler —
 * this only validates the text shape.
 */
export function parseFrame(text: string): Frame | null {
  if (typeof text !== 'string') return null
  const fields = text.split('|')
  if (fields[0] !== MAGIC) return null
  if (fields[1] === 'M') {
    if (fields.length !== META_FIELDS) return null
    const sid = fields[2] ?? ''
    const enc = fields[3] ?? ''
    const rawSize = parseDecimalAtLeast(fields[4] ?? '', 0)
    const deflateSize = parseDecimalAtLeast(fields[5] ?? '', 1)
    const totalChunks = parseDecimalAtLeast(fields[6] ?? '', 1)
    const chunkSize = parseDecimalAtLeast(fields[7] ?? '', 1)
    const sha256 = fields[8] ?? ''
    const fileNameB64 = fields[9] ?? ''
    if (!SID_PATTERN.test(sid) || enc !== 'none') return null
    if (rawSize === null || deflateSize === null || totalChunks === null || chunkSize === null) return null
    if (!SHA_PATTERN.test(sha256) || !validFileNameB64(fileNameB64)) return null
    return { type: 'meta', sid, enc, rawSize, deflateSize, totalChunks, chunkSize, sha256, fileNameB64 }
  }
  if (fields[1] === 'D') {
    if (fields.length !== DATA_FIELDS) return null
    const sid = fields[2] ?? ''
    const blockIndex = parseDecimalAtLeast(fields[3] ?? '', 0)
    const totalChunks = parseDecimalAtLeast(fields[4] ?? '', 1)
    const crc32 = fields[5] ?? ''
    const payload = fields[6] ?? ''
    if (!SID_PATTERN.test(sid)) return null
    if (blockIndex === null || totalChunks === null) return null
    if (!CRC_PATTERN.test(crc32) || !validPayload(payload) || !payloadIsCanonicalBase91(payload)) return null
    return { type: 'data', sid, blockIndex, totalChunks, crc32, payload }
  }
  return null
}

/** Canonical length of the base91 payload (its byte count must be representable). */
function payloadIsCanonicalBase91(payload: string): boolean {
  return payload.length % 5 !== 1
}

/** True when the text is exactly the base91 alphabet (used by tests). */
export function isBase91Text(text: string): boolean {
  return BASE91_PATTERN.test(text) && text.length > 0
}
