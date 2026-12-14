// Workflow list data (cards F3.1/F3.2): the workflows list plus each row's
// latest run — the status dot source (ui-workflow 接口表: 状态点 = 每行
// `GET /workflows/:id/runs?limit=1`). One `useQueries` fan collects the
// per-workflow latest runs so both the list bar and the recent-runs table
// read the same cache. Shared by the list page and the run panel page.
import { useQueries, useQuery } from '@tanstack/react-query'
import type { Api, ApiError } from '@infinia/v2-client'
import type { Run, Workflow, WorkflowList } from '@infinia/v2-protocol'

import { useOptionalApi } from '../../chat/session/api.js'

export const WORKFLOWS_QUERY_KEY = ['workflows'] as const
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
