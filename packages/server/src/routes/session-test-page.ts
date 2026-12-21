import type { ListEnvelope } from '@infinia/v2-protocol'

import type { PageQuery } from './helpers.js'

/**
 * The pagination slicing of the session-route fakes (`FakeWorkspace.tree` /
 * `changes`, card R2.1b); split out of `session-test-support.ts` by the
 * 500-line rule when card W-A added the PATCH `order` recording.
 */

/** Cursor = last returned key; `null` when the list is exhausted (R5). */
export function fakePage<T>(items: T[], query: PageQuery, keyOf: (item: T) => string): ListEnvelope<T> {
  let start = 0
  if (query.cursor !== undefined) {
    const index = items.findIndex((item) => keyOf(item) === query.cursor)
    if (index >= 0) start = index + 1
  }
  const page = items.slice(start, start + query.limit)
  const more = start + query.limit < items.length
  const last = page[page.length - 1]
  return { items: page, nextCursor: more && last !== undefined ? keyOf(last) : null }
}
