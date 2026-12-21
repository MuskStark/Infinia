import { LearningError, type LearningResponse } from '@infinia/v2-protocol'

/**
 * Shared parsing helpers of the learning engine (specs/happylearning R9,
 * R15, R16): the folded field lookup of the platform responses, the JSON
 * body reader, the numeric/string coercions of R10/R12/R14, the duration
 * format of R15, the token redaction of R7 and the body status rules of
 * R9/R14. No I/O — the response arrives fully decoded through the port.
 */

/** Clock injection point: epoch milliseconds; omitted reads the wall clock. */
export interface LearningNowOptions {
  /**
   * Epoch milliseconds used for the `updatedAt` stamp (R10) and the `_t`
   * query parameter (R11/R13). Defaults to the current wall clock so tests
   * can pin it for determinism.
   */
  now?: number
}

/** Case-insensitive, underscore-free key fold (specs/happylearning R9): `periodDataRU` ≡ `periodDataRu` ≡ `period_data_ru`. */
export function foldKey(key: string): string {
  return key.toLowerCase().replaceAll('_', '')
}

/** Folded lookup on a parsed JSON object; undefined when the object or the key is missing. */
export function foldedGet(object: Record<string, unknown> | null, key: string): unknown {
  if (object === null) return undefined
  const folded = foldKey(key)
  for (const [entryKey, value] of Object.entries(object)) {
    if (foldKey(entryKey) === folded) return value
  }
  return undefined
}

/** Narrows a parsed JSON value to a plain object; null for null, arrays and primitives. */
export function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

/** Parses the response body; a body that is not JSON is PLATFORM_BAD_JSON (specs/happylearning R16). */
export function parseJsonBody(response: LearningResponse): unknown {
  try {
    return JSON.parse(response.body) as unknown
  } catch {
    throw new LearningError('PLATFORM_BAD_JSON', 'learning platform response body is not valid JSON')
  }
}

/** Optional number: numbers verbatim, booleans as 1/0, numeric strings coerced; otherwise null. */
export function optionalNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'boolean') return value ? 1 : 0
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

/** A number with a fallback for the missing case (specs/happylearning R10/R12: missing reads as 0). */
export function numberOr(value: unknown, fallback: number): number {
  return optionalNumber(value) ?? fallback
}

/** Optional verbatim string: strings as-is, other primitives stringified; null/objects/missing read as null. */
export function optionalString(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return null
}

/** A display name; missing, empty or whitespace-only falls back (specs/happylearning R12/R14). */
export function nameOr(value: unknown, fallback: string): string {
  const name = optionalString(value)
  return name !== null && name.trim() !== '' ? name : fallback
}

/** Case-insensitive header lookup on the response header table. */
export function headerValue(headers: Record<string, string>, name: string): string | undefined {
  const folded = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === folded) return value
  }
  return undefined
}

/** Matches any `m0biletoken=…` occurrence up to the next `;` or the end, name matched case-insensitively (R7). */
const TOKEN_PATTERN = /m0biletoken=[^;]*/gi

/** Masks token occurrences for logs, error messages and tool results (specs/happylearning R7). */
export function redact(text: string): string {
  return text.replaceAll(TOKEN_PATTERN, 'm0biletoken=***')
}

/** `H:MM:SS` with any number of hour digits and two-digit minute/second fields (specs/happylearning R15). */
const PLAYTIME_PATTERN = /^(\d+):(\d{2}):(\d{2})$/

/**
 * Parses the platform's `playtimeformat` duration (specs/happylearning R15)
 * into seconds: `H:MM:SS` with `H ≥ 0` in any number of digits and `MM`/`SS`
 * exactly two digits below 60 — `0:37:00` → 2220, `1:01:01` → 3661, while
 * `37:00` and `0:60:00` read as null, as does anything that is not a string.
 */
export function parsePlaytime(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const match = PLAYTIME_PATTERN.exec(value)
  if (match === null) return null
  const hours = match[1]
  const minutes = match[2]
  const seconds = match[3]
  if (hours === undefined || minutes === undefined || seconds === undefined) return null
  const hourValue = Number(hours)
  const minuteValue = Number(minutes)
  const secondValue = Number(seconds)
  if (minuteValue >= 60 || secondValue >= 60) return null
  return hourValue * 3600 + minuteValue * 60 + secondValue
}

/** Builds the PLATFORM_REJECTED error, carrying the platform's `msg` redacted through R7. */
function rejection(status: unknown, record: Record<string, unknown> | null): LearningError {
  const msg = record === null ? null : optionalString(foldedGet(record, 'msg'))
  const redacted = msg !== null && msg.trim() !== '' ? `: ${redact(msg)}` : ''
  return new LearningError(
    'PLATFORM_REJECTED',
    `learning platform rejected the request (status ${String(status)})${redacted}`,
  )
}

/**
 * The old-interface body status rule (specs/happylearning R9): an absent
 * `status` field is success; a present one must be 200 or the response is a
 * PLATFORM_REJECTED carrying the platform `msg`.
 */
export function rejectUnlessOldStatusOk(payload: unknown): void {
  const record = asRecord(payload)
  if (record === null) return
  const status = foldedGet(record, 'status')
  if (status === undefined || status === null || status === 200) return
  throw rejection(status, record)
}

/**
 * The course-interface body status rule (specs/happylearning R14): the
 * `status` field must be present and exactly 200, or the response is a
 * PLATFORM_REJECTED carrying the platform `msg`.
 */
export function rejectUnlessCourseStatusOk(payload: unknown): void {
  const record = asRecord(payload)
  const status = record === null ? undefined : foldedGet(record, 'status')
  if (status === 200) return
  throw rejection(status, record)
}
