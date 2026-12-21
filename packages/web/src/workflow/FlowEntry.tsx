/*
 * The 「工作流」 entry route (ui-workflow R40): `/flow` opens the canvas
 * directly. It resolves the workflow to open — the one the builder last
 * showed, else the most recent one — and replaces itself with that
 * workflow's builder route. With nothing to open (a fresh install, an empty
 * list) or when the list cannot be read, it falls back to the list page,
 * where the template shelf and 新建 live. While the list loads the route
 * renders nothing, so the list page never flashes before the canvas.
 */
import { useEffect, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { ApiError, type Api } from '@infinia/v2-client'
import type { WorkflowList } from '@infinia/v2-protocol'

import { useOptionalApi } from '../chat/session/api.js'
import { pickEntryWorkflow, readLastOpened } from './lastOpened.js'
import { WORKFLOWS_QUERY_KEY } from './list/useWorkflowList.js'

export interface FlowEntryProps {
  /** Api override for tests; defaults to the provider seam. */
  api?: Api | null | undefined
}

export function FlowEntry({ api: apiProp }: FlowEntryProps = {}): null {
  const navigate = useNavigate()
  const contextApi = useOptionalApi()
  const api = apiProp === undefined ? contextApi : apiProp
  const list = useQuery<WorkflowList, ApiError>({
    queryKey: WORKFLOWS_QUERY_KEY,
    enabled: api !== null,
    queryFn: ({ signal }) => {
      if (api === null) throw new Error('no api')
      return api.workflows.listWorkflows({}, { signal })
    },
  })
  // The remembered id describes where the user came from; read it once.
  const { lastOpened } = useMemo(() => ({ lastOpened: readLastOpened() }), [])

  // The pick waits for a list that is actually being fetched: a cached answer
  // may name a workflow that was deleted since (React Query hands the cached
  // list back first and refetches behind it), and the entry would open a
  // canvas that no longer exists.
  const fresh = list.data !== undefined && !list.isFetching
  const picked = fresh ? pickEntryWorkflow(list.data.items, lastOpened) : null
  // 'list' covers every way of having nothing to open, including an empty
  // list (a null pick must never become a route parameter).
  const resolved: 'loading' | 'list' | { readonly id: string } =
    list.isError || (api === null && !list.isFetching)
      ? 'list'
      : !fresh
        ? 'loading'
        : picked === null
          ? 'list'
          : { id: picked }

  useEffect(() => {
    if (resolved === 'loading') return
    if (resolved === 'list') {
      void navigate({ to: '/workflows', replace: true })
      return
    }
    void navigate({ to: '/workflows/$id/builder', params: { id: resolved.id }, replace: true })
  }, [navigate, resolved])

  return null
}
