// Workflow list data (cards F3.1/F3.2): the workflows list plus each row's
// latest run — the status dot source (ui-workflow 接口表: 状态点 = 每行
// `GET /workflows/:id/runs?limit=1`). One `useQueries` fan collects the
// per-workflow latest runs so both the list bar and the recent-runs table
// read the same cache. Shared by the list page and the run panel page.
import { useEffect, useRef, useState } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import { ApiError, type Api } from '@infinia/v2-client'
import type { Run, RunList, Workflow, WorkflowList } from '@infinia/v2-protocol'

import { useOptionalApi } from '../../chat/session/api.js'

export const WORKFLOWS_QUERY_KEY = ['workflows'] as const

/**
 * Reading one workflow keeps the app's retry habit for transport failures,
 * but never retries a 404: the workflow is gone, and retrying only holds the
 * builder on a blank canvas for seconds before it falls back to the entry
 * (ui-workflow R40).
 */
export const WORKFLOW_READ_RETRY = {
  retry: (failureCount: number, error: unknown): boolean =>
    !(error instanceof ApiError && error.status === 404) && failureCount < 3,
}
export const WORKFLOW_LATEST_RUN_KEY = 'workflow-latest-run'
export const WORKFLOW_TEMPLATES_QUERY_KEY = ['workflow-templates'] as const
export const WORKFLOW_RUNS_QUERY_KEY = 'workflow-runs'

/** The history query key for one workflow (startedAt-descending, R7). */
export function workflowRunsKey(workflowId: string): readonly unknown[] {
  return [WORKFLOW_RUNS_QUERY_KEY, workflowId] as const
}

/** The single-run query key (`GET /runs/:id`). */
export function runKey(runId: string): readonly unknown[] {
  return ['run', runId] as const
}

function requireApi(api: Api | null): Api {
  if (api === null) {
    throw new Error('this query needs an Api provider or override; it is disabled without one')
  }
  return api
}

/** Shared guard for the page-level queryFns (throws a developer error). */
export function requireWorkflowApi(api: Api | null): Api {
  return requireApi(api)
}

export interface WorkflowListData {
  workflows: Workflow[]
  /** Latest run per workflow id; absent while the fan-up query is in flight. */
  latestRuns: Map<string, Run | undefined>
  loading: boolean
  error: ApiError | null
  reload(): void
}

export function useWorkflowListData(apiOverride?: Api | null | undefined): WorkflowListData {
  const contextApi = useOptionalApi()
  const api = apiOverride ?? contextApi

  const workflowsQuery = useQuery<WorkflowList, ApiError>({
    queryKey: WORKFLOWS_QUERY_KEY,
    enabled: api !== null,
    queryFn: ({ signal }) => requireApi(api).workflows.listWorkflows({}, { signal }),
  })

  const workflows = workflowsQuery.data?.items ?? []

  const runQueries = useQueries({
    queries: workflows.map((workflow) => ({
      queryKey: [WORKFLOW_LATEST_RUN_KEY, workflow.id] as const,
      enabled: api !== null,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        requireApi(api).workflows.listRuns(workflow.id, { limit: 1 }, { signal }),
    })),
  })

  const latestRuns = new Map<string, Run | undefined>()
  workflows.forEach((workflow, index) => {
    latestRuns.set(workflow.id, runQueries[index]?.data?.items[0])
  })

  return {
    workflows,
    latestRuns,
    loading: api !== null && workflowsQuery.isPending,
    error: workflowsQuery.error,
    reload: () => {
      void workflowsQuery.refetch()
    },
  }
}

// ——— run history pagination (card W5, ui-workflow R26) ———

/** R26: the first history page and every 加载更多 page fetch 20 entries. */
export const WORKFLOW_RUNS_PAGE_LIMIT = 20

export interface WorkflowRunsPages {
  /** Every loaded page concatenated, newest first. */
  runs: Run[]
  /** The last answer's cursor; null once the history is exhausted. */
  nextCursor: string | null
  /** True only while no page has data yet (the first load). */
  loading: boolean
  /** True while the trailing page request is in flight. */
  loadingMore: boolean
  error: ApiError | null
  reload(): void
  /** Appends the next page; a no-op without a cursor (R26). */
  loadMore(): void
}

/**
 * Cursor pagination over `GET /workflows/:id/runs` (R26): the first page
 * fetches 20 entries, 加载更多 appends the next page keyed by the previous
 * answer's `nextCursor`. Pages are separate cache entries under the shared
 * `workflowRunsKey` prefix, so the run-panel invalidations still refetch
 * every loaded page.
 */
/** How often the head page of a workflow's run history refetches. */
export const WORKFLOW_RUNS_POLL_MS = 5000

export function useWorkflowRunsPages(
  apiOverride: Api | null | undefined,
  workflowId: string,
): WorkflowRunsPages {
  const contextApi = useOptionalApi()
  const api = apiOverride ?? contextApi
  // One entry per loaded page: the head page has no cursor, the rest carry
  // the cursor they were fetched with. A workflow switch restarts at the head.
  const [pages, setPages] = useState<readonly string[]>([])
  useEffect(() => {
    setPages([])
  }, [workflowId])

  const queries = useQueries({
    queries: [null, ...pages].map((cursor) => ({
      queryKey: [...workflowRunsKey(workflowId), cursor ?? 'head'] as const,
      enabled: api !== null,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        requireWorkflowApi(api).workflows.listRuns(
          workflowId,
          { limit: WORKFLOW_RUNS_PAGE_LIMIT, ...(cursor === null ? {} : { cursor }) },
          { signal },
        ),
        // The head page follows runs this panel did not start itself (a webhook
        // or schedule delivery); older pages only load on demand.
        ...(cursor === null ? { refetchInterval: WORKFLOW_RUNS_POLL_MS } : {}),
    })),
  })

  // The useQueries result array has an unstable identity (a fresh object per
  // render), so a plain `useMemo(…, [queries])` recomputes every render and
  // hands the page a new `runs` array each time — its snapshot effect keys on
  // that and would loop forever. The query results themselves (`query.data`)
  // are referentially stable between refetches, so the concatenated list is
  // cached on those identities instead.
  const pageDatas = queries.map((query) => query.data)
  const runsCache = useRef<{ datas: (RunList | undefined)[]; runs: Run[] }>({ datas: [], runs: [] })
  if (
    runsCache.current.datas.length !== pageDatas.length ||
    pageDatas.some((data, index) => runsCache.current.datas[index] !== data)
  ) {
    runsCache.current = { datas: pageDatas, runs: pageDatas.flatMap((data) => data?.items ?? []) }
  }
  const runs = runsCache.current.runs

  const last = queries[queries.length - 1]
  const nextCursor = last?.data?.nextCursor ?? null
  const loading = api !== null && queries.every((query) => query.isPending)
  const loadingMore = queries.length > 1 && (last?.isPending ?? false)
  // `fetchResource` rejects with ApiError; the queries' generic Error degrades
  // to the same instance, so the cast only restores the precise type.
  const error = (queries.find((query) => query.error !== null)?.error ?? null) as ApiError | null

  return {
    runs,
    nextCursor,
    loading,
    loadingMore,
    error,
    reload: () => {
      for (const query of queries) void query.refetch()
    },
    loadMore: () => {
      if (nextCursor === null) return
      setPages((current) => (current[current.length - 1] === nextCursor ? current : [...current, nextCursor]))
    },
  }
}
