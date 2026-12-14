import { z } from 'zod'

import { DEFAULT_TASK_OUTPUT_LIMIT_BYTES, TASK_ERROR_CODES, TaskRegistryError } from '../../../tasks/index.js'
import type { TaskRegistrySource } from '../../../tasks/index.js'
import type { Tool, ToolContext, ToolResult } from '../../types.js'

/**
 * The `task-output` tool (specs/tools/builtin.md, card C33): reads a byte
 * slice of one background task's output log through the session's task
 * registry (the injected `TaskOutputReader` does the file I/O — the core has
 * none) and reports the record. Registered always; without a wired registry
 * source it answers `TASK_UNAVAILABLE` (ask-user/skill precedent).
 */

export const TaskOutputInputSchema = z.strictObject({
  taskId: z.string().min(1),
  offset: z.number().int().optional(),
  limit: z.number().int().optional(),
})
export type TaskOutputInput = z.infer<typeof TaskOutputInputSchema>

export function createTaskOutputTool(tasks?: TaskRegistrySource): Tool<TaskOutputInput> {
  return {
    name: 'task-output',
    description: "Read a slice of a background task's output file and report the task's status.",
    inputSchema: TaskOutputInputSchema,
    // builtin.md: read+workspace — allowed by the read row in every sandbox.
    capability: { effect: 'read', scope: 'workspace' },
    target: (input) => input.taskId,
    summarize: (output) => {
      const shaped = output as { taskId?: unknown; status?: unknown; totalBytes?: unknown }
      const taskId = typeof shaped.taskId === 'string' ? shaped.taskId : ''
      const status = typeof shaped.status === 'string' ? shaped.status : 'unknown'
      const totalBytes = typeof shaped.totalBytes === 'number' ? shaped.totalBytes : 0
      return `task ${taskId} (${status}, ${String(totalBytes)} bytes)`
    },
    async execute(input, ctx) {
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
        const output = await registry.readOutput(
          input.taskId,
          input.offset ?? 0,
          input.limit ?? DEFAULT_TASK_OUTPUT_LIMIT_BYTES,
        )
        return { ok: true, output }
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
