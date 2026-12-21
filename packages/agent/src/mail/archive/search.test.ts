import { describe, expect, it } from 'vitest'

import { ARCHIVE_QUERY_DEFAULT_LIMIT, ARCHIVE_QUERY_MAX_LIMIT, queryArchive } from './search.js'
import type { ArchiveQueryRecord } from './search.js'

/**
 * The `archive_query` filter (specs/mail R29, E21): case-insensitive literal
 * substring on sender and subject, exact folder and account, date bounds on
 * `sentAt`, order `COALESCE(sentAt, receivedAt, archivedAt) DESC, id DESC`,
 * limit 1–100 and offset ≥ 0.
 */

function record(overrides: Partial<ArchiveQueryRecord> & { id: number }): ArchiveQueryRecord {
  return {
    accountId: 1,
    folder: 'INBOX',
    subject: 'Hello',
    from: 'alice@example.com',
    sentAt: null,
    receivedAt: null,
    archivedAt: 1000,
    ...overrides,
  }
}

const RECORDS: ArchiveQueryRecord[] = [
  record({ id: 1, from: 'a%b@example.com', archivedAt: 100 }),
  record({ id: 2, from: 'alice@example.com', subject: '50% off', archivedAt: 200 }),
  record({ id: 3, from: 'bob@example.com', subject: 'plain', archivedAt: 300 }),
  record({ id: 4, from: 'ALICE@OTHER.COM', subject: 'HELLO again', sentAt: 50, archivedAt: 400 }),
]

// Sort keys: 1 → archivedAt 100, 2 → archivedAt 200, 3 → archivedAt 300, 4 → sentAt 50.
const SORTED_IDS = [3, 2, 1, 4]

describe('queryArchive literal matching (R29, E21)', () => {
  it('matches a literal `%` in the sender only (E21)', () => {
    expect(queryArchive(RECORDS, { sender: '%' }).map((hit) => hit.id)).toEqual([1])
  })

  it('matches a literal `%` in the subject', () => {
    expect(queryArchive(RECORDS, { subject: '%' }).map((hit) => hit.id)).toEqual([2])
  })

  it('matches sender and subject case-insensitively', () => {
    expect(queryArchive(RECORDS, { sender: 'ALICE' }).map((hit) => hit.id)).toEqual([2, 4])
    expect(queryArchive(RECORDS, { subject: 'hello' }).map((hit) => hit.id)).toEqual([1, 4])
  })

  it('keeps the R29 order for unfiltered queries', () => {
    expect(queryArchive(RECORDS, {}).map((hit) => hit.id)).toEqual(SORTED_IDS)
  })

  it('filters on exact folder and account id', () => {
    const wide = [
      ...RECORDS,
      record({ id: 5, folder: 'inbox', from: 'alice@example.com', archivedAt: 1500 }),
      record({ id: 6, accountId: 2, folder: 'INBOX', from: 'alice@example.com', archivedAt: 1000 }),
    ]
    // `alice` also matches record 4's `ALICE@OTHER.COM`; folder is case-sensitive.
    expect(queryArchive(wide, { folder: 'INBOX', sender: 'alice' }).map((hit) => hit.id)).toEqual([6, 2, 4])
    expect(queryArchive(wide, { accountId: 2, sender: 'alice' }).map((hit) => hit.id)).toEqual([6])
  })

  it('applies inclusive sentAt bounds and drops messages without sentAt when a bound is given', () => {
    const wide = [
      ...RECORDS,
      record({ id: 7, sentAt: 500 }),
      record({ id: 8, sentAt: 10 }),
    ]
    expect(queryArchive(wide, { start: 50, end: 300 }).map((hit) => hit.id)).toEqual([4])
    expect(queryArchive(wide, { end: 499 }).map((hit) => hit.id)).toEqual([4, 8])
    // No bounds: the sentAt-less rows stay in.
    expect(queryArchive(wide, {})).toHaveLength(6)
  })
})

describe('queryArchive ordering and paging (R29)', () => {
  // Sort keys: 1 → archivedAt 900; 2 and 5 → receivedAt 800; 3 and 4 → sentAt 700.
  const mixed = [
    record({ id: 1, sentAt: null, receivedAt: null, archivedAt: 900 }),
    record({ id: 2, sentAt: null, receivedAt: 800, archivedAt: 100 }),
    record({ id: 3, sentAt: 700, receivedAt: 999, archivedAt: 100 }),
    record({ id: 4, sentAt: 700, receivedAt: 1, archivedAt: 1 }),
    record({ id: 5, sentAt: null, receivedAt: 800, archivedAt: 50 }),
  ]

  it('orders by COALESCE(sentAt, receivedAt, archivedAt) DESC, then id DESC', () => {
    expect(queryArchive(mixed, {}).map((hit) => hit.id)).toEqual([1, 5, 2, 4, 3])
  })

  it('defaults the limit, caps it at 100 and honors offset', () => {
    const many = Array.from({ length: 150 }, (_, index) => record({ id: 150 - index, archivedAt: index + 1 }))
    expect(ARCHIVE_QUERY_DEFAULT_LIMIT).toBe(50)
    expect(ARCHIVE_QUERY_MAX_LIMIT).toBe(100)
    expect(queryArchive(many, {})).toHaveLength(50)
    expect(queryArchive(many, { limit: 500 })).toHaveLength(100)
    expect(queryArchive(many, { limit: 0 })).toHaveLength(1) // clamped to 1
    expect(queryArchive(many, { offset: 149 })).toHaveLength(1)
    // archivedAt grows with descending id, so the order is id 1, 2, 3, ….
    expect(queryArchive(many, { offset: 10, limit: 5 }).map((hit) => hit.id)).toEqual([11, 12, 13, 14, 15])
  })
})
