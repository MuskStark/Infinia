/**
 * R5 pagination for the provider domain (S-15 全局约定), split out of
 * `service.ts` so each file stays small. `limit` defaults to 50 and clamps
 * to 1–200; the cursor is the key of the last item of the previous page and
 * an unknown cursor restarts from the top.
 */

/** R5 pagination input; `limit` defaults to 50 and clamps to 1–200. */
export interface ProviderListQuery {
  cursor?: string | undefined
  limit?: number | undefined
}

/** `{ items, nextCursor }` collection page (S-15 全局约定). */
export interface ProviderPage<T> {
  items: T[]
  nextCursor: string | null
}

export const DEFAULT_LIMIT = 50
export const MAX_LIMIT = 200

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_LIMIT
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(limit)))
}

/** Cursor = key of the last item of the previous page; unknown cursors restart. */
export function paginate<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
  query: ProviderListQuery | undefined,
): ProviderPage<T> {
  const limit = clampLimit(query?.limit)
  let start = 0
  const cursor = query?.cursor
  if (cursor !== undefined && cursor !== '') {
    const index = items.findIndex((item) => keyOf(item) === cursor)
    if (index >= 0) start = index + 1
  }
  const page = items.slice(start, start + limit)
  const last = page[page.length - 1]
  const more = start + limit < items.length
  return { items: page, nextCursor: more && last !== undefined ? keyOf(last) : null }
}
