/*
 * Server data for the `@` / `/` panels (card F2.11). The mention panel lists
 * workspace files — S-15's tree route is lazy per directory (R16), so the
 * query walks it breadth-first with `listTree`, collecting file nodes until
 * the plan's first-200 cap or a bounded request budget is reached. The skill
 * panel lists `GET /skills` filtered to `enabled`. Both filter client-side
 * against the text after the trigger character; both stay disabled (no
 * requests at all) until their panel actually opens.
 */
import { useQuery } from '@tanstack/react-query'
import type { Api, ApiError } from '@infinia/v2-client'
import type { TreeNode } from '@infinia/v2-protocol'

import { useApi } from '../session/api.js'
import { WORKSPACE_QUERY_KEY } from '../session/queries.js'
import type { TriggerItem } from './TriggerPanel.js'

/** The workspace slice of the injected Api. */
type WorkspaceApi = Api['workspace']

/** The plan's cap: the panel shows at most the first 200 workspace files. */
export const MENTION_FILE_LIMIT = 200
/** Hard budget of tree pages per walk; a deep tree stays a bounded number of calls. */
const MAX_TREE_REQUESTS = 40

function fileItems(nodes: readonly TreeNode[]): { files: TreeNode[]; dirs: string[] } {
  const files: TreeNode[] = []
  const dirs: string[] = []
  for (const node of nodes) {
    if (node.kind === 'file') files.push(node)
    else dirs.push(node.path)
  }
  return { files, dirs }
}

/** BFS over the lazy tree route; resolves early at the 200-file cap. */
export async function walkWorkspaceFiles(
  api: WorkspaceApi,
  signal: AbortSignal,
  sessionId?: string | null,
): Promise<TreeNode[]> {
  const scope = sessionId === null || sessionId === undefined ? {} : { sessionId }
  const files: TreeNode[] = []
  const pendingDirs: string[] = ['']
  let requests = 0
  while (pendingDirs.length > 0 && files.length < MENTION_FILE_LIMIT && requests < MAX_TREE_REQUESTS) {
    const dir = pendingDirs.shift() ?? ''
    const page = await api.listTree({ path: dir === '' ? undefined : dir, limit: MENTION_FILE_LIMIT, ...scope }, { signal })
    requests += 1
    const { files: dirFiles, dirs } = fileItems(page.items)
    for (const file of dirFiles) {
      if (files.length >= MENTION_FILE_LIMIT) break
      files.push(file)
    }
    for (const child of dirs) pendingDirs.push(child)
    // Cursor pagination within one directory is not expected at panel scale,
    // but honour it so a huge flat directory still walks its second page.
    let cursor = page.nextCursor
    while (cursor !== null && files.length < MENTION_FILE_LIMIT && requests < MAX_TREE_REQUESTS) {
      const next = await api.listTree({ path: dir === '' ? undefined : dir, cursor, limit: MENTION_FILE_LIMIT, ...scope }, { signal })
      requests += 1
      const more = fileItems(next.items)
      for (const file of more.files) {
        if (files.length >= MENTION_FILE_LIMIT) break
        files.push(file)
      }
      for (const child of more.dirs) pendingDirs.push(child)
      cursor = next.nextCursor
    }
  }
  return files
}

/** Tree-derived, cap-limited file list for the `@` panel. */
export function useWorkspaceFiles(open: boolean, sessionId: string | null) {
  const api = useApi()
  return useQuery<TreeNode[], ApiError, TriggerItem[]>({
    queryKey: [...WORKSPACE_QUERY_KEY, 'files', sessionId ?? 'host'],
    queryFn: ({ signal }) => walkWorkspaceFiles(api.workspace, signal, sessionId),
    enabled: open,
    staleTime: 10_000,
    select: (files) =>
      files.slice(0, MENTION_FILE_LIMIT).map((file) => ({
        id: file.path,
        label: file.name,
        hint: file.path,
      })),
  })
}

interface SkillLike {
  id: string
  name: string
  description: string
  enabled: boolean
}

/** `GET /skills` filtered to enabled ones for the `/` panel. */
export function useEnabledSkills(open: boolean) {
  const api = useApi()
  return useQuery<SkillLike[], ApiError, TriggerItem[]>({
    queryKey: ['skills', 'enabled'],
    queryFn: ({ signal }) => api.skills.listSkills({ limit: MENTION_FILE_LIMIT }, { signal }).then((page) => page.items),
    enabled: open,
    staleTime: Number.POSITIVE_INFINITY,
    select: (skills) =>
      skills
        .filter((skill) => skill.enabled)
        .map((skill) => ({ id: skill.id, label: skill.name, hint: skill.description })),
  })
}
