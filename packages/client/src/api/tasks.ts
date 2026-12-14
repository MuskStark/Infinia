import {
  BackgroundTaskListSchema,
  BackgroundTaskSchema,
  TaskOutputViewSchema,
  type BackgroundTask,
  type BackgroundTaskList,
  type TaskOutputView,
} from '@infinia/v2-protocol'

import {
  buildQuery,
  fetchResource,
  type ApiContext,
  type RequestOptions,
} from './http.js'

/**
 * Background-task routes (specs/http/SPEC.md 路由表「会话」+ RULES.md R44,
 * card C33; the stop route added by R45 / card W3): views of a session's
 * background command registry — the same records and output slices the
 * `task-output` / `task-stop` tools serve.
 */

/** Query of the output-slice window (R44: byte offsets; limit 1–65536). */
export interface TaskOutputQuery {
  offset?: number | undefined
  limit?: number | undefined
}

export function createTasksApi(ctx: ApiContext) {
  return {
    /** GET /sessions/:id/tasks — all records, newest first (R44/E41). */
    listTasks(sessionId: string, options: RequestOptions = {}): Promise<BackgroundTaskList> {
      return fetchResource(
        ctx,
        BackgroundTaskListSchema,
        'GET',
        `/api/v1/sessions/${encodeURIComponent(sessionId)}/tasks`,
        {},
        options.signal,
      )
    },

    /** GET …/tasks/:taskId/output — the byte-window slice view (R44/E41). */
    getTaskOutput(
      sessionId: string,
      taskId: string,
      query: TaskOutputQuery = {},
      options: RequestOptions = {},
    ): Promise<TaskOutputView> {
      return fetchResource(
        ctx,
        TaskOutputViewSchema,
        'GET',
        `/api/v1/sessions/${encodeURIComponent(sessionId)}/tasks/${encodeURIComponent(taskId)}/output`,
        { query: buildQuery({ offset: query.offset, limit: query.limit }) },
        options.signal,
      )
    },

    /** POST …/tasks/:taskId/stop — kill a running task; 202 + record (R45). */
    stopTask(sessionId: string, taskId: string, options: RequestOptions = {}): Promise<BackgroundTask> {
      return fetchResource(
        ctx,
        BackgroundTaskSchema,
        'POST',
        `/api/v1/sessions/${encodeURIComponent(sessionId)}/tasks/${encodeURIComponent(taskId)}/stop`,
        {},
        options.signal,
      )
    },
  }
}

export type TasksApi = ReturnType<typeof createTasksApi>
