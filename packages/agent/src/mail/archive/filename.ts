/**
 * The `.eml` file-name rule of the mail archive (specs/mail R26, card 归档):
 * a safe subject, a 254-byte UTF-8 name budget that always keeps the
 * `_<uid>.eml` suffix, the `folder-<first 24 hex of SHA-256(folder)>`
 * directory and the reversed-range check R25 runs before a server call.
 * Pure computation — the caller writes the bytes through its own port.
 */

import { sha256Of } from '../../tools/internal/sha256.js'

/** Runs of these are collapsed to one `_`; leading/trailing `._-` are stripped. */
const UNSAFE_SUBJECT_CHARS = /[^\p{L}\p{N}._-]+/gu

/** The whole file name (subject, `_<uid>.eml` included) fits this many UTF-8 bytes. */
export const ARCHIVE_FILE_NAME_MAX_BYTES = 254

const encoder = new TextEncoder()

function utf8ByteLength(text: string): number {
  return encoder.encode(text).byteLength
}

/** Drop the last code point of a string (never a surrogate half). */
function dropLastCodePoint(text: string): string {
  const points = Array.from(text)
  return points.slice(0, points.length - 1).join('')
}

/**
 * The safe subject (R26): every run of characters outside letters, numbers
 * and `._-` becomes one `_`, leading/trailing `._-` disappear, and an empty
 * result falls back to `message`.
 */
export function safeSubjectOf(subject: string | null | undefined): string {
  const replaced = (subject ?? '').replace(UNSAFE_SUBJECT_CHARS, '_')
  const trimmed = replaced.replace(/^[._-]+/, '').replace(/[._-]+$/, '')
  return trimmed === '' ? 'message' : trimmed
}

/**
 * `<safeSubject>_<uid>.eml` (R26): when the name exceeds the 254 UTF-8 byte
 * budget the subject is truncated code-point-wise from its tail until the
 * name fits — the `_<uid>.eml` suffix is never touched.
 */
export function archiveFileName(subject: string | null | undefined, uid: string): string {
  const suffix = `_${uid}.eml`
  let safe = safeSubjectOf(subject)
  while (utf8ByteLength(safe + suffix) > ARCHIVE_FILE_NAME_MAX_BYTES && safe !== '') {
    safe = dropLastCodePoint(safe)
  }
  return `${safe}${suffix}`
}

/**
 * `folder-<first 24 hex of SHA-256(folder)>` (R26). The folder name is
 * already text, so hashing its UTF-8 string with the agent's string SHA-256
 * is exactly the byte-capable hash R26 asks for — no separate bytes path
 * exists or is needed.
 */
export function folderDirectoryName(folder: string): string {
  return `folder-${sha256Of(folder).slice(0, 24)}`
}

/**
 * The archive path under the output directory (R26):
 * `account-<accountId>/<hashed folder>/<safe file name>`.
 */
export function archiveRelativePath(
  accountId: number,
  folder: string,
  subject: string | null | undefined,
  uid: string,
): string {
  return `account-${accountId}/${folderDirectoryName(folder)}/${archiveFileName(subject, uid)}`
}

/**
 * The R25 range check: a concrete `start > end` (both present) is the only
 * reversal; a half-open or absent range collects without complaint.
 */
export function isStartAfterEnd(start: number | undefined, end: number | undefined): boolean {
  return start !== undefined && end !== undefined && start > end
}
