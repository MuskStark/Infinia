// Server-data hooks for the workspace panel (card F2.15): the lazy tree
// (one query per directory, root = null), the change list, the file preview,
// the per-file diff of a selected change (third walkthrough item 1) and the
// revert mutation. Every mutation invalidates the whole
// ['workspace'] prefix so the tree, the preview cache and the change list
// all refetch the server truth after a revert (R18).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ApiError } from '@infinia/v2-client'
import type { Diff, FileChange, TreeNode, WorkspaceFile } from '@infinia/v2-protocol'

import { useApi } from '../session/api.js'
import { sessionScopeOf, useWorkspaceSession } from './sessionScope.js'

export const WORKSPACE_QUERY_ROOT = ['workspace'] as const

/** Collapse/expand and preview re-opens reuse a page for this long. */
const TREE_STALE_TIME_MS = 30_000

/** `null` lists the root directory (the `path` query param is omitted). */
export function treeQueryKey(dirPath: string | null): readonly [string, string, string | null] {
  return ['workspace', 'tree', dirPath]
}

export function fileQueryKey(path: string): readonly [string, string, string] {
  return ['workspace', 'file', path]
}

/** The same key, owned by one session's project folder (the `host` bucket when unscoped). */
function scoped(key: readonly (string | null)[], sessionId: string | undefined): (string | null)[] {
  return [key[0] ?? '', sessionId ?? 'host', ...key.slice(1)]
}

/**
 * One directory listing. The tree mounts a level per expanded directory, so
 * children are requested only when their parent is expanded (F2.15 懒加载).
 * A short staleTime keeps collapse/expand round-trips on the cached page;
 * the revert mutation's invalidation always forces a fresh fetch.
 */
export function useWorkspaceTreeQuery(dirPath: string | null) {
  const api = useApi()
  const sessionId = useWorkspaceSession()
  return useQuery<{ items: TreeNode[]; nextCursor: string | null }, ApiError>({
    queryKey: scoped(treeQueryKey(dirPath), sessionId),
    queryFn: ({ signal }) =>
      api.workspace.listTree({ ...(dirPath === null ? {} : { path: dirPath }), ...sessionScopeOf(sessionId) }, { signal }),
    staleTime: TREE_STALE_TIME_MS,
  })
}

/** The changes eligible for revert (R18) — the 变更 tab's whole list. */
export function useWorkspaceChangesQuery() {
  const api = useApi()
  const sessionId = useWorkspaceSession()
  return useQuery<{ items: FileChange[]; nextCursor: string | null }, ApiError>({
    queryKey: scoped(['workspace', 'changes'], sessionId),
    queryFn: ({ signal }) => api.workspace.listChanges(sessionScopeOf(sessionId), { signal }),
  })
}

/** The preview payload of one file; disabled while no file is selected. */
export function useWorkspaceFileQuery(path: string | null) {
  const api = useApi()
  const sessionId = useWorkspaceSession()
  return useQuery<WorkspaceFile, ApiError>({
    queryKey: scoped(fileQueryKey(path ?? ''), sessionId),
    queryFn: ({ signal }) => api.workspace.getFile({ path: path ?? '', ...sessionScopeOf(sessionId) }, { signal }),
    enabled: path !== null,
    staleTime: TREE_STALE_TIME_MS,
  })
}

/**
 * The unified diff of one changed file (third walkthrough item 1), keyed per
 * session and path so two sessions looking at the same workspace path never
 * share a cached diff. Disabled while no change row is selected; the revert
 * mutation's `['workspace']` invalidation refetches it after a revert.
 */
export function diffQueryKey(
  sessionId: string | null,
  path: string,
): readonly [string, string, string, string] {
  return ['workspace', 'diff', sessionId ?? '', path]
}

export function useWorkspaceDiffQuery(sessionId: string | null | undefined, path: string | null) {
  const api = useApi()
  const scopedSession = useWorkspaceSession()
  const scope = sessionScopeOf(sessionId === null || sessionId === undefined ? scopedSession : sessionId)
  return useQuery<Diff, ApiError>({
    queryKey: diffQueryKey(scope.sessionId ?? null, path ?? ''),
    queryFn: ({ signal }) => api.workspace.getDiff({ path: path ?? '', ...scope }, { signal }),
    enabled: path !== null,
  })
}

/**
 * POST /workspace/revert (R18): `{ path }` reverts one file, omitting it
 * reverts everything the change list shows. On settle every workspace query
 * is invalidated, so the caller only needs to render the fresh lists.
 */
export function useWorkspaceRevert() {
  const api = useApi()
  const queryClient = useQueryClient()
  const sessionId = useWorkspaceSession()
  const query = sessionScopeOf(sessionId)
  return useMutation<void, ApiError, { path?: string }>({
    mutationFn: ({ path }) =>
      path === undefined
        ? api.workspace.revertWorkspace({}, { sessionId })
        : api.workspace.revertWorkspace({ path }, { sessionId }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: WORKSPACE_QUERY_ROOT })
    },
  })
}
