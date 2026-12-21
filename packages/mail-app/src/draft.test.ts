import { describe, expect, it, vi } from 'vitest'
import { DRAFT_KEY, defaultStore, emptyDraft, loadDraft, normalizeCc, normalizeRecipients, saveDraft, type KeyValueStore } from './draft.js'

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return { data, getItem: key => (data.has(key) ? (data.get(key) as string) : null), setItem: (key, value) => void data.set(key, value), removeItem: key => void data.delete(key) }
}

describe('normalizeRecipients (E9)', () => {
  it('trims, dedupes case-insensitively keeping the smallest spelling, and sorts case-insensitively', () => {
    expect(normalizeRecipients(['b@x', ' A@x ', 'a@x', ''])).toEqual(['A@x', 'b@x'])
    expect(normalizeRecipients(['CAROL@X', 'carol@x'])).toEqual(['CAROL@X'])
  })

  it('sorts by lowercase even when the kept spellings interleave', () => {
    expect(normalizeRecipients(['B@x', 'a@x', 'A@x'])).toEqual(['A@x', 'B@x'])
  })
})

describe('normalizeCc (E9)', () => {
  it('drops anyone already in to, case-insensitively', () => {
    expect(normalizeCc(['a@x', 'C@X', 'd@x'], ['A@x', 'b@x'])).toEqual(['C@X', 'd@x'])
  })
})

describe('draft persistence (R33)', () => {
  it('saves under infinia.mail.compose.v1 and loads it back', () => {
    const store = memoryStore()
    const draft = { ...emptyDraft(), subject: 'hi', to: normalizeRecipients(['a@x', 'b@x']), html: '<p>hi</p>', text: 'hi' }
    saveDraft(store, draft)
    expect(store.data.has(DRAFT_KEY)).toBe(true)
    expect(loadDraft(store)).toEqual(draft)
  })

  it('a corrupted draft is dropped', () => {
    const store = memoryStore()
    store.setItem(DRAFT_KEY, '{not json')
    expect(loadDraft(store)).toBeNull()
    store.setItem(DRAFT_KEY, JSON.stringify({ mode: 'direct', subject: 5 }))
    expect(loadDraft(store)).toBeNull()
    store.setItem(DRAFT_KEY, JSON.stringify({ mode: 'wat', to: [] }))
    expect(loadDraft(store)).toBeNull()
  })

  it('an absent draft reads as null', () => {
    expect(loadDraft(memoryStore())).toBeNull()
  })

  it('storage failures never break the caller', () => {
    const failing: KeyValueStore = { getItem: () => null, setItem: () => { throw new Error('quota') }, removeItem: () => {} }
    expect(() => saveDraft(failing, emptyDraft())).not.toThrow()
    expect(loadDraft(failing)).toBeNull()
  })

  it('defaultStore wraps localStorage when available and an in-memory map when not', () => {
    const store = defaultStore()
    saveDraft(store, emptyDraft())
    expect(loadDraft(store)).toEqual(emptyDraft())
    vi.restoreAllMocks()
  })
})
