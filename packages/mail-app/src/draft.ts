/**
 * The compose draft (specs/mail R33): localStorage `infinia.mail.compose.v1`, debounced by
 * the caller. Stores the normalised recipients, subject, sanitised HTML and plain text —
 * never attachments, never confirmation state. A corrupted draft is dropped; localStorage
 * unavailable (sandboxed iframe) falls back to memory for the session.
 */

export const DRAFT_KEY = 'infinia.mail.compose.v1'

export type RecipientMode = 'direct' | 'tags'

export interface ComposeDraft {
  mode: RecipientMode
  recipientTagIds: string[]
  to: string[]
  cc: string[]
  subject: string
  html: string
  text: string
}

export interface KeyValueStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/** E9: trim, drop empties, dedupe by lowercase keeping the first spelling, sort by lowercase. */
export function normalizeRecipients(values: readonly string[]): string[] {
  const byLower = new Map<string, string>()
  for (const raw of values) {
    const value = raw.trim()
    if (value === '') continue
    const lower = value.toLowerCase()
    const existing = byLower.get(lower)
    if (existing === undefined || value < existing) byLower.set(lower, value)
  }
  return [...byLower.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, value]) => value)
}

/** Normalised cc: normalised recipients minus anyone already in `to` (case-insensitive). */
export function normalizeCc(values: readonly string[], to: readonly string[]): string[] {
  const toLower = new Set(to.map(value => value.toLowerCase()))
  return normalizeRecipients(values.filter(value => !toLower.has(value.trim().toLowerCase())))
}

export function emptyDraft(): ComposeDraft {
  return { mode: 'direct', recipientTagIds: [], to: [], cc: [], subject: '', html: '', text: '' }
}

function isDraft(value: unknown): value is ComposeDraft {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  const strings = ['subject', 'html', 'text'].every(key => typeof record[key] === 'string')
  const arrays = ['recipientTagIds', 'to', 'cc'].every(key => Array.isArray(record[key]))
  return strings && arrays && (record['mode'] === 'direct' || record['mode'] === 'tags')
}

/** Reads the draft; a corrupted or off-shape payload is dropped (returns null). */
export function loadDraft(store: KeyValueStore): ComposeDraft | null {
  let raw: string | null
  try {
    raw = store.getItem(DRAFT_KEY)
  } catch {
    return null
  }
  if (raw === null) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    return isDraft(parsed) ? (parsed as ComposeDraft) : null
  } catch {
    return null
  }
}

/** Writes the draft; storage failures are swallowed (drafting must never break composing). */
export function saveDraft(store: KeyValueStore, draft: ComposeDraft): void {
  try {
    store.setItem(DRAFT_KEY, JSON.stringify(draft))
  } catch {
    // quota exceeded, or storage gone — the in-memory state remains authoritative
  }
}

/** The browser's localStorage, or an in-memory stand-in when it is unavailable. */
export function defaultStore(): KeyValueStore {
  try {
    const probe = '__infinia_mail_probe__'
    window.localStorage.setItem(probe, '1')
    window.localStorage.removeItem(probe)
    return window.localStorage
  } catch {
    const memory = new Map<string, string>()
    return {
      getItem: (key: string) => (memory.has(key) ? (memory.get(key) as string) : null),
      setItem: (key: string, value: string) => void memory.set(key, value),
      removeItem: (key: string) => void memory.delete(key),
    }
  }
}
