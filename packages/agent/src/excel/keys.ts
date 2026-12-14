/**
 * Grouping keys (specs/excel/SPEC.md R9, card R6.2a): the trimmed display
 * text of the split column's cell; empty text, or any of the 18 no-value
 * markers (case-insensitive), collapses to the shared `INVALID` key. Grouping
 * itself is case-sensitive in first-seen order (the caller's insertion-ordered
 * map takes care of that).
 */

/** The key all no-value cells group under (R9). */
export const INVALID_KEY = 'INVALID'

/** The 18 no-value markers of R9, compared case-insensitively. */
const NO_VALUE_MARKERS = new Set([
  'NA',
  'N/A',
  'NULL',
  'NIL',
  'NONE',
  'NAN',
  '#N/A',
  '#NULL!',
  '#REF!',
  '#DIV/0!',
  '#VALUE!',
  '#NAME?',
  '#NUM!',
  '#ERROR!',
  '-',
  '--',
  '—',
  'N.A.',
  'N.A',
])

/** Normalised group key of a split-column display text (R9). */
export function groupKey(displayText: string): string {
  const key = displayText.trim()
  if (key === '' || NO_VALUE_MARKERS.has(key.toUpperCase())) return INVALID_KEY
  return key
}
