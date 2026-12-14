import type { SessionState, WorkspaceService } from '@infinia/v2-agent'
import type { PageQuery } from '@infinia/v2-server'

/**
 * Workspace change-list helpers for the session routes' workspace facet
 * (moved out of `routes.ts` so every module stays small, plan §2.3 rule 5).
 */

const PAGE_LIMIT = 200

/** One folded per-file change record (S-15 FileChange shape). */
export interface ChangeItem {
  path: string
  status: 'added' | 'modified' | 'removed'
  additions: number
  deletions: number
  /** Present once a snapshot store is wired (R34): true = baseline copy exists. */
  baseline?: boolean
}

/** Full change list of one session (the service paginates; callers merge). */
export async function allChanges(workspace: WorkspaceService, state: SessionState): Promise<ChangeItem[]> {
  const items: ChangeItem[] = []
  let cursor: string | undefined
  for (;;) {
    const page = await workspace.changes(state, {
      limit: PAGE_LIMIT,
      ...(cursor === undefined ? {} : { cursor }),
    })
    for (const change of page.items) {
      const item: ChangeItem = {
        path: change.path,
        status: change.status,
        additions: change.additions,
        deletions: change.deletions,
      }
      if (change.baseline !== undefined) item.baseline = change.baseline
      items.push(item)
    }
    cursor = page.nextCursor ?? undefined
    if (cursor === undefined) return items
  }
}

/**
 * Slices a fully ordered, filtered list into one page. The cursor carries the
 * last returned key; an unknown cursor restarts from the top of the list.
 */
export function paginate<T>(
  items: readonly T[],
  query: PageQuery,
  keyOf: (item: T) => string,
): { items: T[]; nextCursor: string | null } {
  const limit = Math.min(PAGE_LIMIT, Math.max(1, query.limit))
  let start = 0
  if (query.cursor !== undefined) {
    const index = items.findIndex((item) => keyOf(item) === query.cursor)
    if (index >= 0) start = index + 1
  }
  const page = items.slice(start, start + limit)
  const more = start + limit < items.length
  const last = page[page.length - 1]
  return { items: page, nextCursor: more && last !== undefined ? keyOf(last) : null }
}
