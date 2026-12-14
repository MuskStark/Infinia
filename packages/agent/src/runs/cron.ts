/**
 * Five-field cron parsing and the "next fire" calculator (S-11 校验表 cron row
 * + 「下次触发」 cron rule, card R2.9). Hand-written, no dependencies. Field
 * order is minute (0-59), hour (0-23), day-of-month (1-31), month (1-12),
 * day-of-week (0-6, 0 = Sunday). Each field allows a star, a number, a range
 * `a-b`, a stepped range `a-b/step`, a stepped star (`star` over `step`, e.g.
 * "every 15th minute") and comma lists of those atoms; names (`jan`/`mon`),
 * `@` shorthands, a seconds field and `n/step` are not supported. When both
 * day-of-month and day-of-week are restricted (neither a bare star), the
 * POSIX union applies: either match makes the day fireable. The next-fire
 * scan walks local calendar days forward for at most 366 days (spec R:
 * 向前逐日扫描至多 366 天) and returns epoch milliseconds in the server's
 * local timezone; DST folds are handled by ECMAScript's local-time mapping
 * (a skipped local time lands on the next valid local instant).
 */

/** One per-segment validation problem; `field` is 0–4, or 5 for the shape. */
export interface CronProblem {
  field: number
  message: string
}

/** The parsed match sets of one expression (sorted, unique). */
export interface CronFields {
  minutes: readonly number[]
  hours: readonly number[]
  daysOfMonth: readonly number[]
  /** false when the day-of-month field is a bare `*`. */
  daysOfMonthRestricted: boolean
  months: readonly number[]
  daysOfWeek: readonly number[]
  /** false when the day-of-week field is a bare `*`. */
  daysOfWeekRestricted: boolean
}

export type CronParseResult = { ok: true; fields: CronFields } | { ok: false; problems: CronProblem[] }

interface FieldBounds {
  min: number
  max: number
}

const FIELD_BOUNDS: readonly FieldBounds[] = [
  { min: 0, max: 59 },
  { min: 0, max: 23 },
  { min: 1, max: 31 },
  { min: 1, max: 12 },
  { min: 0, max: 6 },
]

const FIELD_NAMES: readonly string[] = ['minute', 'hour', 'day-of-month', 'month', 'day-of-week']

function isInteger(text: string): boolean {
  return /^\d+$/.test(text)
}

/**
 * Parses one comma-free atom: a star, a number, `a-b`, a stepped range
 * `a-b/step` or a stepped star. Mutates `out` with matched values and
 * returns null on success or a problem message.
 */
function parseAtom(atom: string, bounds: FieldBounds, out: { values: Set<number>; star: boolean }): string | null {
  if (atom === '*') {
    out.star = true
    for (let value = bounds.min; value <= bounds.max; value += 1) out.values.add(value)
    return null
  }
  const stepSplit = atom.split('/', 2)
  const rangeText = stepSplit[0] ?? ''
  const stepText = stepSplit[1]
  if (stepSplit.length > 1 && (!isInteger(stepText ?? '') || Number(stepText) < 1)) {
    return `step must be a positive integer, got "${String(stepText)}"`
  }
  const step = stepSplit.length > 1 ? Number(stepText) : 1
  let first: number
  let last: number
  if (rangeText === '*') {
    first = bounds.min
    last = bounds.max
  } else if (rangeText.includes('-')) {
    const parts = rangeText.split('-', 2)
    const a = parts[0] ?? ''
    const b = parts[1] ?? ''
    if (!isInteger(a) || !isInteger(b)) return `"${rangeText}" is not a number or range`
    first = Number(a)
    last = Number(b)
    if (first > last) return `range lower bound ${first} exceeds upper bound ${last}`
  } else {
    if (!isInteger(rangeText)) return `"${rangeText}" is not a number`
    if (stepSplit.length > 1) {
      return `"${rangeText}/${String(stepText)}" is not supported; use "*/${String(stepText)}" or "a-b/${String(stepText)}"`
    }
    first = Number(rangeText)
    last = first
  }
  if (first < bounds.min || last > bounds.max) {
    return `value out of range ${bounds.min}-${bounds.max}`
  }
  for (let value = first; value <= last; value += step) out.values.add(value)
  return null
}

function parseField(expr: string, field: number): { values: readonly number[]; star: boolean } | CronProblem {
  const bounds = FIELD_BOUNDS[field] ?? { min: 0, max: 0 }
  const atoms = expr.split(',')
  const out: { values: Set<number>; star: boolean } = { values: new Set<number>(), star: false }
  for (const atom of atoms) {
    if (atom === '') {
      return { field, message: `empty list entry in ${FIELD_NAMES[field] ?? ''} field` }
    }
    if (out.star || (atom === '*' && atoms.length > 1)) {
      return { field, message: `"*" cannot be combined in a list` }
    }
    const problem = parseAtom(atom, bounds, out)
    if (problem !== null) return { field, message: problem }
  }
  return { values: [...out.values].sort((a, b) => a - b), star: out.star }
}

/** Parses a five-field cron expression; every problem is listed (E12/E13). */
export function parseCron(expr: string): CronParseResult {
  const problems: CronProblem[] = []
  const trimmed = expr.trim()
  const segments = trimmed.split(/\s+/)
  if (segments.length !== 5 || trimmed === '') {
    problems.push({ field: 5, message: `expected exactly 5 whitespace-separated fields, got ${segments.length === 0 ? 0 : segments.length}` })
    return { ok: false, problems }
  }
  const fields: (readonly number[])[] = []
  const stars: boolean[] = []
  for (let field = 0; field < 5; field += 1) {
    const segment = segments[field] ?? ''
    const parsed = parseField(segment, field)
    if ('message' in parsed) {
      problems.push({ field: parsed.field, message: `${FIELD_NAMES[field] ?? ''}: ${parsed.message}` })
      continue
    }
    fields.push(parsed.values)
    stars.push(parsed.star)
  }
  if (problems.length > 0) return { ok: false, problems }
  return {
    ok: true,
    fields: {
      minutes: fields[0] ?? [],
      hours: fields[1] ?? [],
      daysOfMonth: fields[2] ?? [],
      daysOfMonthRestricted: !(stars[2] ?? true),
      months: fields[3] ?? [],
      daysOfWeek: fields[4] ?? [],
      daysOfWeekRestricted: !(stars[4] ?? true),
    },
  }
}

/** Whether the local day matches month and (POSIX-union) day fields. */
function dayMatches(fields: CronFields, day: Date): boolean {
  if (!fields.months.includes(day.getMonth() + 1)) return false
  const domMatch = fields.daysOfMonthRestricted && fields.daysOfMonth.includes(day.getDate())
  const dowMatch = fields.daysOfWeekRestricted && fields.daysOfWeek.includes(day.getDay())
  if (fields.daysOfMonthRestricted && fields.daysOfWeekRestricted) return domMatch || dowMatch
  if (fields.daysOfMonthRestricted) return domMatch
  if (fields.daysOfWeekRestricted) return dowMatch
  return true
}

/**
 * The first local instant strictly after `afterMs` matching the fields, or
 * null when no day matches within 366 days (e.g. February 31st).
 */
export function nextCronFire(fields: CronFields, afterMs: number): number | null {
  const after = new Date(afterMs)
  const cursor = new Date(after.getFullYear(), after.getMonth(), after.getDate())
  for (let scanned = 0; scanned <= 366; scanned += 1) {
    if (dayMatches(fields, cursor)) {
      for (const hour of fields.hours) {
        for (const minute of fields.minutes) {
          const candidate = new Date(
            cursor.getFullYear(),
            cursor.getMonth(),
            cursor.getDate(),
            hour,
            minute,
            0,
            0,
          ).getTime()
          if (candidate > afterMs) return candidate
        }
      }
    }
    cursor.setDate(cursor.getDate() + 1)
  }
  return null
}
