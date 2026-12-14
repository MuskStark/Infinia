/**
 * Date/time number formats (specs/excel/SPEC.md R11, card R6.2a): decide
 * whether a cell's number format means a date, a time or a plain number, and
 * render serial values accordingly (UTC arithmetic, 1900 or 1904 system).
 */

/** Kind of date/time meaning a number format carries (R11). */
export type DateTimeKind = 'date' | 'time' | 'datetime' | 'number'

export interface NumberFormatClassification {
  kind: DateTimeKind
  /** Render the date part only (built-ins 14–16 or a custom code without h/s). */
  dateOnly: boolean
}

/** Built-in date/time ids: 14–17 and 22 carry a date (R11). */
const BUILTIN_DATE_IDS = new Set([14, 15, 16, 17, 22])
/** 14–16 are date-only; 17 (mmm-yy) and 22 carry a time position as well. */
const BUILTIN_DATE_ONLY_IDS = new Set([14, 15, 16])
/** Built-in time-only ids: 18–21 and 45–47 (R11). */
const BUILTIN_TIME_IDS = new Set([18, 19, 20, 21, 45, 46, 47])

/**
 * Classify a cell's number format (R11): built-in ids are table-driven; a
 * custom code is a date/time format when, after stripping quoted/bracketed
 * sections, it still contains one of the letters `y m d h s`.
 */
export function classifyNumberFormat(
  numFmtId: number,
  numFmtCodes: Map<number, string>,
): NumberFormatClassification {
  if (BUILTIN_TIME_IDS.has(numFmtId)) return { kind: 'time', dateOnly: false }
  if (BUILTIN_DATE_IDS.has(numFmtId)) {
    return { kind: 'datetime', dateOnly: BUILTIN_DATE_ONLY_IDS.has(numFmtId) }
  }
  const code = numFmtCodes.get(numFmtId)
  if (code === undefined) return { kind: 'number', dateOnly: false }
  const stripped = stripFormatCode(code)
  if (!/[ymdhs]/.test(stripped)) return { kind: 'number', dateOnly: false }
  if (isTimeOnly(stripped)) return { kind: 'time', dateOnly: false }
  return { kind: 'datetime', dateOnly: !/[hs]/.test(stripped) }
}

/**
 * Reduce a custom format code to its date/time letters (R11): quoted `…`
 * sections are literals and go away; `[…]` sections collapse to one marker
 * letter (they carry elapsed-time context like `[h]:mm`); AM/PM tokens are
 * removed; the rest lowercases.
 */
function stripFormatCode(code: string): string {
  const withoutQuotes = code.replace(/"[^"]*"/g, '')
  const withMarkers = withoutQuotes.replace(/\[([^\]]*)\]/g, (_all, section: string) => {
    const lower = section.toLowerCase()
    if (lower.includes('h')) return 'h'
    if (lower.includes('s')) return 's'
    if (lower.includes('m')) return 'm'
    return ''
  })
  return withMarkers.replace(/am\/pm|a\/p/gi, '').toLowerCase()
}

/**
 * Nearest date/time letter around an index, skipping separators (`:` `/` `.`
 * `-` space): the letter that decides whether an `m` run means minutes.
 */
function nearestLetter(text: string, from: number, step: 1 | -1): string {
  let index = from
  while (index >= 0 && index < text.length) {
    const char = text[index]
    if (char !== undefined && /[a-z]/.test(char)) return char
    index += step
  }
  return ''
}

/**
 * Time-only decision (R11, card heuristic — the deterministic rule this
 * engine implements): the stripped code contains `h` or `s`, no `y`/`d`, and
 * no month `m`. An `m` run of 3+ is a month name; a run of 1–2 is minutes
 * when the nearest letter before it is `h`/`s` or the nearest letter after it
 * is `s` (`hh:mm`, `mm:ss`, `mmss`), and a month otherwise (`m-dd`).
 */
function isTimeOnly(stripped: string): boolean {
  if (!/[hs]/.test(stripped) || /[yd]/.test(stripped)) return false
  for (const match of stripped.matchAll(/m+/g)) {
    const run = match[0] ?? ''
    const index = match.index ?? 0
    if (run.length >= 3) return false
    const previous = nearestLetter(stripped, index - 1, -1)
    const next = nearestLetter(stripped, index + run.length, 1)
    const minutes = previous === 'h' || previous === 's' || next === 's'
    if (!minutes) return false
  }
  return true
}

const MS_PER_DAY = 86_400_000
const DAY_SECONDS = 86_400
/** 1900 date system: serial 0 is 1899-12-30 (R11). */
const EPOCH_1900 = Date.UTC(1899, 11, 30)
/** 1904 date system: serial 0 is 1904-01-01, 1462 days later (R11). */
const EPOCH_1904 = Date.UTC(1904, 0, 1)

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0')
}

/** Split a serial into whole days and the remainder seconds, rounding to the nearest second (R11). */
function splitSerial(serial: number): { days: number; daySeconds: number } {
  const totalSeconds = Math.round(serial * DAY_SECONDS)
  const days = Math.floor(totalSeconds / DAY_SECONDS)
  return { days, daySeconds: totalSeconds - days * DAY_SECONDS }
}

function secondsToClock(daySeconds: number): string {
  const hours = Math.floor(daySeconds / 3600)
  const minutes = Math.floor((daySeconds % 3600) / 60)
  const seconds = daySeconds % 60
  return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)}`
}

/** Serial → `YYYY-MM-DD` in the given date system, computed in UTC (R11). */
export function serialToDateString(serial: number, date1904: boolean): string {
  const { days } = splitSerial(serial)
  const epoch = date1904 ? EPOCH_1904 : EPOCH_1900
  const date = new Date(epoch + days * MS_PER_DAY)
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1, 2)}-${pad(date.getUTCDate(), 2)}`
}

/** Serial → `HH:mm:ss`; a full day carries into the date via `days`. */
export function serialToTimeString(serial: number): string {
  return secondsToClock(splitSerial(serial).daySeconds)
}

/**
 * Render a serial for its classified format (R11): time-only → `HH:mm:ss`;
 * date-only → `YYYY-MM-DD`; otherwise `YYYY-MM-DD HH:mm:ss` with a zero
 * clock omitted.
 */
export function renderSerial(
  serial: number,
  classification: NumberFormatClassification,
  date1904: boolean,
): string {
  if (classification.kind === 'time') return serialToTimeString(serial)
  const date = serialToDateString(serial, date1904)
  if (classification.dateOnly) return date
  const { daySeconds } = splitSerial(serial)
  if (daySeconds === 0) return date
  return `${date} ${secondsToClock(daySeconds)}`
}
