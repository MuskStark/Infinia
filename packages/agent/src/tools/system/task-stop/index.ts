import { z } from 'zod'

import { TASK_ERROR_CODES, TaskRegistryError } from '../../../tasks/index.js'
import type { TaskRegistrySource } from '../../../tasks/index.js'
import type { Tool, ToolContext, ToolResult } from '../../types.js'

/**
 * The `task-stop` tool (specs/tools/builtin.md, card C33): kills one running
 * background command through the session's task registry and records it as
 * `cancelled`; idempotent on already-finished records. Registered always;
 * without a wired registry source it answers `TASK_UNAVAILABLE`.
 */

export const TaskStopInputSchema = z.strictObject({
  taskId: z.string().min(1),
})
export type TaskStopInput = z.infer<typeof TaskStopInputSchema>

export function createTaskStopTool(tasks?: TaskRegistrySource): Tool<TaskStopInput> {
  return {
    name: 'task-stop',
    description: 'Stop a running background command; the task is recorded as cancelled.',
    inputSchema: TaskStopInputSchema,
    // builtin.md: write+workspace — stopping a process is a side effect and
    // follows the write row of the decision table (S-03 R1).
    capability: { effect: 'write', scope: 'workspace' },
    target: (input) => input.taskId,
    summarize: (output) => {
      const shaped = output as { taskId?: unknown; status?: unknown }
      const taskId = typeof shaped.taskId === 'string' ? shaped.taskId : ''
      const status = typeof shaped.status === 'string' ? shaped.status : 'unknown'
      return status === 'cancelled' ? `stopped task ${taskId}` : `task ${taskId} already ${status}`
    },
    execute: async (input: TaskStopInput, ctx: ToolContext): Promise<ToolResult> => {
      const registry = tasks?.registryFor(ctx.sessionId)
      if (registry === undefined) {
        return {
          ok: false,
          error: {
            code: TASK_ERROR_CODES.unavailable,
            message: 'no background task registry is wired into this session (configuration error)',
          },
        }
      }
      try {
        const record = registry.stop(input.taskId)
        return { ok: true, output: { taskId: record.taskId, status: record.status } }
      } catch (error) {
        if (error instanceof TaskRegistryError) {
          const message =
            error.code === TASK_ERROR_CODES.notFound
              ? `no background task '${input.taskId}' exists in this session`
              : error.message
          return { ok: false, error: { code: error.code, message } }
        }
        throw error
      }
    },
  }
}
