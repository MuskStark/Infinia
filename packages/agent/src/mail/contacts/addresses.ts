/**
 * Address and free-text normalization for the Email Center (specs/mail R6,
 * R14, R15): contact emails carry `@` and are stored lowercased; nickname
 * and notes trim to `null` when blank. The import pipeline and the contact
 * tools share these two rules so a manual save and an imported row land in
 * the store in exactly the same shape.
 */

/**
 * Normalizes one email address (R6/R14): trims, lowercases and requires `@`.
 * Answers `null` for a blank or `@`-less value — callers decide whether that
 * is a row error or a rejected argument.
 */
export function normalizeEmailAddress(value: string): string | null {
  const trimmed = value.trim().toLowerCase()
  if (trimmed === '' || !trimmed.includes('@')) return null
  return trimmed
}

/** Trims one optional free-text cell; blank trims to `null` (the old store's NULL). */
export function normalizeOptionalText(value: string): string | null {
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}
