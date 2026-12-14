// Workspace file search for the command palette (card F1.5).
//
// Strategy — bounded BFS (chosen over "search only the already-loaded layer"):
// the tree API is lazy per directory, so a plain loaded-layer search would
// miss every file the workspace panel has not expanded yet, and the palette
// is often used before the panel was ever opened. Instead the search walks
// the tree breadth-first from the root, but strictly bounded:
//   - at most WORKSPACE_SEARCH_MAX_DIRECTORY_REQUESTS listTree calls (each
//     paged cursor follow counts as one request),
//   - at most WORKSPACE_SEARCH_MAX_FILES matches collected (the card's
//     「前 500」), stopping the crawl as soon as the cap is reached.
// A failed directory listing is skipped (the crawl continues elsewhere)
// because a failure in one subtree must not blank the results.
import type { ListTreeParams, RequestOptions } from '@infinia/v2-client'
import type { TreeNode } from '@infinia/v2-protocol'

/** Hard cap on result items (card F1.5: 快速打开工作区文件，前 500). */
export const WORKSPACE_SEARCH_MAX_FILES = 500

/**
 * Hard cap on directory listings per search. Bounds worst-case latency and
 * server load for deep/wide workspaces; results found before the cap still
 * show, the crawl simply stops instead of running endlessly.
 */
export const WORKSPACE_SEARCH_MAX_DIRECTORY_REQUESTS = 100

/** The one workspace call the search needs, so tests can stub just this. */
export type WorkspaceTreeApi = {
  listTree(
    params: ListTreeParams,
    options?: RequestOptions,
  ): Promise<{ items: TreeNode[]; nextCursor: string | null }>
}

type TreePage = { items: TreeNode[]; nextCursor: string | null }

function nameMatches(node: TreeNode, needle: string): boolean {
  return node.name.toLowerCase().includes(needle)
}

function collectPage(
  page: TreePage,
  needle: string,
  found: TreeNode[],
  queue: string[],
  queued: Set<string>,
): void {
  for (const node of page.items) {
    if (node.kind === 'dir') {
      if (!queued.has(node.path)) {
        queued.add(node.path)
        queue.push(node.path)
      }
      continue
    }
    if (found.length < WORKSPACE_SEARCH_MAX_FILES && nameMatches(node, needle)) {
      found.push(node)
    }
  }
}

/**
 * Breadth-first crawl from the workspace root collecting files whose name
 * contains `query` (case-insensitive substring). Aborts early once the
 * request budget or the match cap is exhausted. An empty query matches
 * nothing — the palette only files results for a non-empty query.
 */
export async function searchWorkspaceFiles(
  api: WorkspaceTreeApi,
  query: string,
  signal?: AbortSignal,
): Promise<TreeNode[]> {
  const needle = query.trim().toLowerCase()
  if (needle === '') return []
  const found: TreeNode[] = []
  const queue: string[] = ['']
  const queued = new Set<string>([''])
  let requests = 0
  while (queue.length > 0 && requests < WORKSPACE_SEARCH_MAX_DIRECTORY_REQUESTS) {
    const dir = queue.shift()
    if (dir === undefined) break
    const baseParams: ListTreeParams = dir === '' ? {} : { path: dir }
    let page: TreePage
    try {
      page = await api.listTree(baseParams, { signal })
    } catch {
      continue // unreachable directory: skip it, keep crawling elsewhere
    }
    requests += 1
    collectPage(page, needle, found, queue, queued)
    // Follow this directory's paging before moving on; every page counts
    // against the same request budget.
    let cursor = page.nextCursor
    while (
      cursor !== null &&
      requests < WORKSPACE_SEARCH_MAX_DIRECTORY_REQUESTS &&
      found.length < WORKSPACE_SEARCH_MAX_FILES
    ) {
      try {
        page = await api.listTree({ ...baseParams, cursor }, { signal })
      } catch {
        break
      }
      requests += 1
      collectPage(page, needle, found, queue, queued)
      cursor = page.nextCursor
    }
    if (signal?.aborted) return found
  }
  return found
}
