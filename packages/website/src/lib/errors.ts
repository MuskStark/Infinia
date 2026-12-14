import { MESSAGES, type Messages } from '../i18n/index.js'
import { ApiError } from './api.js'

/*
 * What a page shows for a failed call (S-25 R26): the server's code, looked
 * up in the i18n tables — never the server's English message. Codes without
 * a line of their own fall back to the generic notice.
 */

const FALLBACK: keyof Messages = 'common.error'

/** The i18n key that explains `error` to the visitor. */
export function errorKeyOf(error: unknown): keyof Messages {
  const code = error instanceof ApiError ? error.code : typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : ''
  if (code === '') return FALLBACK
  const key = `error.${code}` as keyof Messages
  return key in MESSAGES.zh ? key : FALLBACK
}

/** The table key for a code, or null when the tables have no line for it. */
export function hasErrorKey(code: string): boolean {
  const key = `error.${code}` as keyof Messages
  return key in MESSAGES.zh
}
