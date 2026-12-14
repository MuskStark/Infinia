// Server-data hooks for the background-task UI (specs/web R21/R22, card W3):
// the session's task list with the 3-second running poll, the tail-window
// output query, and the optimistic stop mutation. Query keys hang off the
// session key space; every failure stays local to the panel (toast only).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { ApiError } from '@infinia/v2-client'
import type { BackgroundTaskList, TaskOutputView } from '@infinia/v2-protocol'
import { useToast } from '@infinia/v2-ui'

import { useApi } from '../session/api.js'

/** Poll cadence while at least one task is running (R21). */
const POLL_MS = 3_000

/** The output window the panel shows (R22: the LAST this many bytes). */
export const TASK_OUTPUT_WINDOW_BYTES = 4_000

export function tasksQueryKey(sessionId: string): readonly [string, string, string] {
  return ['sessions', sessionId, 'tasks']
}

function taskOutputQueryKey(sessionId: string, taskId: string): readonly string[] {
  return ['sessions', sessionId, 'tasks', taskId, 'output']
}

/**
 * The session's task records. Polls every 3 s while any record is `running`
 * (R21) and stops once everything is settled — `refetchInterval` returns
 * false, which tears the interval down.
 */
export function useTasksQuery(sessionId: string) {
  const api = useApi()
  return useQuery<BackgroundTaskList, ApiError>({
    queryKey: tasksQueryKey(sessionId),
    queryFn: ({ signal }) => api.tasks.listTasks(sessionId, { signal }),
    refetchInterval: (query) =>
      query.state.data?.items.some((task) => task.status === 'running') === true ? POLL_MS : false,
  })
}

/**
 * The last {@link TASK_OUTPUT_WINDOW_BYTES} of a task's output (R22): a
 * 1-byte probe learns `totalBytes` (the route clamps limit to ≥1), then the
 * tail window is read. Runs only while the row's toggle is open.
 */
export function useTaskOutputQuery(sessionId: string, taskId: string, enabled: boolean) {
  const api = useApi()
  return useQuery<TaskOutputView, ApiError>({
    queryKey: taskOutputQueryKey(sessionId, taskId),
    queryFn: async ({ signal }) => {
      const probe = await api.tasks.getTaskOutput(sessionId, taskId, { offset: 0, limit: 1 }, { signal })
      const offset = Math.max(0, probe.totalBytes - TASK_OUTPUT_WINDOW_BYTES)
      return api.tasks.getTaskOutput(sessionId, taskId, { offset, limit: TASK_OUTPUT_WINDOW_BYTES }, { signal })
    },
    enabled,
  })
}

/**
 * The row's 停止 action (R22 / S-15 R45): POSTs the stop route and flips the
 * cached row to `cancelled` immediately; a failure rolls the cache back and
 * only toasts. `onSettled` re-reads the server truth so exit codes and
 * endedAt land as they do on the server.
 */
export function useStopTask(sessionId: string): (taskId: string) => void {
  const api = useApi()
  const queryClient = useQueryClient()
  const { t } = useTranslation()
  const toast = useToast()

  const stop = useMutation({
    mutationFn: (taskId: string) => api.tasks.stopTask(sessionId, taskId),
    onMutate: async (taskId: string) => {
      await queryClient.cancelQueries({ queryKey: tasksQueryKey(sessionId) })
      const previous = queryClient.getQueryData<BackgroundTaskList>(tasksQueryKey(sessionId))
      queryClient.setQueryData<BackgroundTaskList>(tasksQueryKey(sessionId), (current) =>
        current === undefined
          ? current
          : {
              ...current,
              items: current.items.map((task) =>
                task.taskId === taskId && task.status === 'running'
                  ? { ...task, status: 'cancelled' as const }
                  : task,
              ),
            },
      )
      return { previous }
    },
    onError: (_error: ApiError, _taskId: string, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(tasksQueryKey(sessionId), context.previous)
      }
      toast.error(t('app.chat.tasks.stopFailed'))
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: tasksQueryKey(sessionId) })
    },
  })

  return (taskId: string) => stop.mutate(taskId)
}
