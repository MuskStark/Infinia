import { describe, expect, it } from 'vitest'

import { planImport, type ImportOptions } from './plan.js'
import { nextIdOf } from './plan.js'
import type { ImportExistingContact, ImportExistingTag } from './shapes.js'
import type { ImportSource, ImportSourceRow } from './types.js'

/**
 * R14–R15 planning and the digest §10.29/§10.30 cases: row validation
 * continues past bad rows; duplicates match case-insensitively by email
 * (`CAROL@` ≡ `carol@`); merge fills blank fields and unions tags, skip
 * leaves duplicates untouched, overwrite replaces fields and tag set; tags
 * are reused case-insensitively keeping the stored casing and new tags keep
 * the original casing; re-importing the same file is idempotent; ids
 * continue from `max + 1`.
 */

const MERGE: ImportOptions = { duplicateMode: 'merge', tagDelimiter: 'auto' }

function row(overrides: Partial<ImportSourceRow>, number = 2): ImportSourceRow {
  return { row: number, email: '', nickname: '', notes: '', tags: '', ...overrides }
}

function source(rows: ImportSourceRow[], fileErrors: ImportSource['fileErrors'] = []): ImportSource {
  return { rows, fileErrors }
}

function existingContact(overrides: Partial<ImportExistingContact>): ImportExistingContact {
  return { id: 1, email: 'a@x.com', nickname: null, notes: null, tagIds: [], createdAt: '2026-01-01T00:00:00.000Z', ...overrides }
}

describe('planImport — row validation (R14, E11, digest §10.30)', () => {
  it('records a row error for a missing or @-less email and keeps the other rows', () => {
    const plan = planImport(
      source([
        row({ email: 'alice@x.com', nickname: 'Alice' }, 2),
        row({ email: '   ' }, 3),
        row({ email: 'not-an-email' }, 4),
      ]),
      MERGE,
      { contacts: [], tags: [], nowIso: '2026-12-21T00:00:00.000Z' },
    )
    expect(plan.rowErrors).toEqual([
      { row: 3, message: 'Missing email address' },
      { row: 4, message: 'Invalid email address: not-an-email' },
    ])
    expect(plan.contacts).toHaveLength(1)
    expect(plan.contacts[0]?.email).toBe('alice@x.com')
  })
})

describe('planImport — creation and tags (R15, digest §10.29)', () => {
  it('creates contacts and tags, keeping new tag casing and first-seen order', () => {
    const plan = planImport(
      source([
        row({ email: 'alice@x.com', nickname: 'Alice', tags: 'Marketing|VIP' }),
        row({ email: 'bob@x.com', nickname: 'Bob', tags: 'Marketing;Sales' }),
      ]),
      MERGE,
      { contacts: [], tags: [], nowIso: '2026-12-21T00:00:00.000Z' },
    )
    expect(plan.counts).toEqual({ created: 2, merged: 0, skipped: 0, tagsCreated: 3, tagsAssigned: 4 })
    expect(plan.createdTags).toEqual(['Marketing', 'VIP', 'Sales'])
    expect(plan.tags).toEqual([
      { id: 1, name: 'Marketing' },
      { id: 2, name: 'VIP' },
      { id: 3, name: 'Sales' },
    ])
    expect(plan.contacts.map((contact) => [contact.email, contact.tagIds])).toEqual([
      ['alice@x.com', [1, 2]],
      ['bob@x.com', [1, 3]],
    ])
    expect(plan.contacts.every((contact) => contact.createdAt === '2026-12-21T00:00:00.000Z')).toBe(true)
  })

  it('reuses existing tags case-insensitively, keeping the stored casing', () => {
    const plan = planImport(
      source([row({ email: 'carol@x.com', tags: 'marketing|vip|New' })]),
      MERGE,
      {
        contacts: [],
        tags: [
          { id: 7, name: 'Marketing' },
          { id: 9, name: 'VIP' },
        ],
        nowIso: '2026-12-21T00:00:00.000Z',
      },
    )
    expect(plan.createdTags).toEqual(['New'])
    expect(plan.tags).toEqual([
      { id: 7, name: 'Marketing' },
      { id: 9, name: 'VIP' },
      { id: 10, name: 'New' },
    ])
    expect(plan.contacts[0]?.tagIds).toEqual([7, 9, 10])
  })

  it('continues ids from max + 1 per document', () => {
    expect(nextIdOf([])).toBe(1)
    expect(nextIdOf([{ id: 4 }, { id: 17 }])).toBe(18)
    const plan = planImport(source([row({ email: 'd@x.com' })]), MERGE, {
      contacts: [existingContact({ id: 11, email: 'a@x.com' })],
      tags: [{ id: 5, name: 'Marketing' }],
      nowIso: '2026-12-21T00:00:00.000Z',
    })
    expect(plan.contacts.map((contact) => contact.id)).toEqual([11, 12])
  })
})

describe('planImport — duplicate modes (E12, digest §10.29)', () => {
  const STORED = [
    existingContact({ id: 3, email: 'carol@x.com', nickname: 'Carol', notes: 'kept', tagIds: [7] }),
  ]
  const TAGS = [{ id: 7, name: 'Marketing' }]
  const CTX = { contacts: STORED, tags: TAGS, nowIso: '2026-12-21T00:00:00.000Z' }

  it('matches emails case-insensitively and merges: fills blanks, unions tags (CAROL@ ≡ carol@)', () => {
    const plan = planImport(
      source([row({ email: '  CAROL@X.com ', nickname: 'Caroline', tags: 'VIP' })]),
      MERGE,
      CTX,
    )
    expect(plan.counts).toEqual({ created: 0, merged: 1, skipped: 0, tagsCreated: 1, tagsAssigned: 1 })
    expect(plan.contacts).toEqual([
      { id: 3, email: 'carol@x.com', nickname: 'Carol', notes: 'kept', tagIds: [7, 8], createdAt: STORED[0]?.createdAt },
    ])
    expect(plan.createdTags).toEqual(['VIP'])
  })

  it('merge keeps existing nickname/notes when the cells are blank', () => {
    const plan = planImport(source([row({ email: 'carol@x.com', tags: 'Marketing' })]), MERGE, CTX)
    expect(plan.counts).toEqual({ created: 0, merged: 1, skipped: 0, tagsCreated: 0, tagsAssigned: 0 })
    expect(plan.contacts[0]).toMatchObject({ nickname: 'Carol', notes: 'kept', tagIds: [7] })
  })

  it('skip leaves the duplicate untouched (the file-wide tags are still resolved, digest §8)', () => {
    const plan = planImport(
      source([row({ email: 'carol@x.com', nickname: 'New name', notes: 'New notes', tags: 'VIP' })]),
      { duplicateMode: 'skip', tagDelimiter: 'auto' },
      CTX,
    )
    expect(plan.counts).toEqual({ created: 0, merged: 0, skipped: 1, tagsCreated: 1, tagsAssigned: 0 })
    expect(plan.createdTags).toEqual(['VIP'])
    expect(plan.contacts).toEqual([
      { id: 3, email: 'carol@x.com', nickname: 'Carol', notes: 'kept', tagIds: [7], createdAt: STORED[0]?.createdAt },
    ])
  })

  it('overwrite replaces nickname, notes and the tag set', () => {
    const plan = planImport(
      source([row({ email: 'carol@x.com', nickname: 'Caroline', notes: 'replaced', tags: 'VIP' })]),
      { duplicateMode: 'overwrite', tagDelimiter: 'auto' },
      CTX,
    )
    expect(plan.counts).toEqual({ created: 0, merged: 1, skipped: 0, tagsCreated: 1, tagsAssigned: 1 })
    expect(plan.contacts[0]).toMatchObject({ nickname: 'Caroline', notes: 'replaced', tagIds: [8] })
  })

  it('re-importing the same file under merge is idempotent', () => {
    const first = planImport(
      source([
        row({ email: 'alice@x.com', nickname: 'Alice', tags: 'Marketing|VIP' }),
        row({ email: 'bob@x.com', nickname: 'Bob', tags: 'Marketing;Sales' }),
      ]),
      MERGE,
      { contacts: [], tags: [], nowIso: '2026-12-21T00:00:00.000Z' },
    )
    const second = planImport(
      source([
        row({ email: 'alice@x.com', nickname: 'Alice', tags: 'Marketing|VIP' }),
        row({ email: 'bob@x.com', nickname: 'Bob', tags: 'Marketing;Sales' }),
      ]),
      MERGE,
      { contacts: first.contacts, tags: first.tags, nowIso: '2026-12-21T00:00:00.000Z' },
    )
    expect(second.counts).toEqual({ created: 0, merged: 2, skipped: 0, tagsCreated: 0, tagsAssigned: 0 })
    expect(second.createdTags).toEqual([])
    expect(second.contacts).toEqual(first.contacts)
    expect(second.tags).toEqual(first.tags)
  })

  it('a repeated email inside one file touches its own earlier row', () => {
    const plan = planImport(
      source([
        row({ email: 'd@x.com', nickname: 'Dee', tags: 'VIP' }),
        row({ email: 'd@x.com', notes: 'second', tags: 'Marketing' }),
      ]),
      MERGE,
      { contacts: [], tags: [], nowIso: '2026-12-21T00:00:00.000Z' },
    )
    expect(plan.counts).toEqual({ created: 1, merged: 1, skipped: 0, tagsCreated: 2, tagsAssigned: 2 })
    expect(plan.contacts[0]).toMatchObject({ nickname: 'Dee', notes: 'second', tagIds: [1, 2] })
  })
})
