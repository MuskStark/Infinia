import type { StorePort } from '@infinia/v2-protocol'

import {
  MEMORY_GLOBAL_PREFIX,
  projectMemoryPrefix,
  readEntriesUnder,
  sessionMemoryPrefix,
} from './keys.js'
import type { MemoryEntry, MemoryScope } from './keys.js'

/**
 * Visibility (specs/memory/SPEC.md R3): the visible set of a session is its
 * own session entries + the current workspace's project entries + every
 * global entry. Everything else reads as nonexistent — this module is the
 * single place that judgement lives, shared by the service, the tool and the
 * injection.
 */

export interface VisibleQuery {
  /** Owning session; absent → the session domain contributes nothing. */
  sessionId?: string | undefined
  /** Current binding; `null`/`''` (unbound) → the project domain is empty. */
  workspaceRoot?: string | null | undefined
  /** Optional post-filter by scope. */
  scope?: MemoryScope | undefined
}

/** `createdAt` ascending, id as the tie-break (R7/E2: oldest first, stable). */
export function byCreatedAsc(a: MemoryEntry, b: MemoryEntry): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/**
 * Can the given session see this entry? Session entries only for their owner,
 * project entries only under the bound root, global always (R3).
 */
export function isVisibleToSession(
  entry: MemoryEntry,
  sessionId: string,
  workspaceRoot: string | null,
): boolean {
  if (entry.scope === 'session') return entry.sessionId === sessionId
  if (entry.scope === 'project') {
    return workspaceRoot !== null && workspaceRoot !== '' && entry.workspaceRoot === workspaceRoot
  }
  return true
}

/**
 * The visible universe for a query (R3), `createdAt` ascending. An absent
 * `sessionId` skips the session domain entirely — matching the HTTP list
 * contract (session entries are returned only when the query names them).
 */
export async function visibleEntries(store: StorePort, query: VisibleQuery): Promise<MemoryEntry[]> {
  const buckets: Array<Promise<MemoryEntry[]>> = [readEntriesUnder(store, MEMORY_GLOBAL_PREFIX)]
  const root = query.workspaceRoot
  if (typeof root === 'string' && root !== '') {
    buckets.push(readEntriesUnder(store, projectMemoryPrefix(root)))
  }
  if (typeof query.sessionId === 'string' && query.sessionId !== '') {
    buckets.push(readEntriesUnder(store, sessionMemoryPrefix(query.sessionId)))
  }
  const entries = (await Promise.all(buckets)).flat()
  const filtered = query.scope === undefined ? entries : entries.filter((entry) => entry.scope === query.scope)
  return filtered.sort(byCreatedAsc)
}
