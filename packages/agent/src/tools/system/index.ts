import type { Clock } from '@infinia/v2-protocol'

import type { TaskRegistrySource } from '../../tasks/index.js'
import type { ToolRegistry } from '../registry.js'
import type { Tool } from '../types.js'
import { createFetchTool } from './fetch/index.js'
import { createRunCommandTool, type RunCommandToolOptions } from './run-command/index.js'
import { createSearchWebTool, type SearchEndpointConfig } from './search-web/index.js'
import { createTaskOutputTool } from './task-output/index.js'
import { createTaskStopTool } from './task-stop/index.js'
import { createTodoTool } from './todo/index.js'

/**
 * Batch-two built-in tools (builtin.md 清单, card R1.10): `run-command`,
 * `todo`, `fetch`, `search-web`. One directory per tool; this module is the
 * batch's composition surface for the registry setup.
 */
export { createFetchTool, FetchInputSchema } from './fetch/index.js'
export { extractLinks, extractSummary, extractTitle } from './fetch/html.js'
export {
  createRunCommandTool,
  RunCommandInputSchema,
  RUN_COMMAND_DEFAULT_TIMEOUT_MS,
  RUN_COMMAND_MAX_TIMEOUT_MS,
  RUN_COMMAND_OUTPUT_LIMIT_BYTES,
  type RunCommandToolOptions,
} from './run-command/index.js'
export { createTaskOutputTool, TaskOutputInputSchema } from './task-output/index.js'
export { createTaskStopTool, TaskStopInputSchema } from './task-stop/index.js'
export {
  createSearchWebTool,
  SearchWebInputSchema,
  SEARCH_DEFAULT_MAX_RESULTS,
  SEARCH_TIMEOUT_MS,
  type SearchEndpointConfig,
  type SearchWebToolOptions,
} from './search-web/index.js'
export {
  createTodoTool,
  todoUpdatedAtOf,
  TodoInputSchema,
  TODO_MAX_CONTENT_CHARS,
  TODO_MAX_ITEMS,
  TODO_STORE_KEY_PREFIX,
} from './todo/index.js'

/** Options for the whole batch, threaded through to the tools that need them. */
export interface SystemToolOptions {
  /** Host-side values the run-command environment whitelist may pass through. */
  execEnv?: Record<string, string> | undefined
  /** The web search endpoint; without it search-web reports UNPROCESSABLE_SEARCH_UNCONFIGURED. */
  search?: SearchEndpointConfig | undefined
  /**
   * C26〔2026-12-04 补〕: timestamps the todo tool's stored `updatedAt` (the
   * R39 stale-todo cadence's write fact); absent → the tool's wall-clock
   * fallback (memory-tool precedent).
   */
  clock?: Clock | undefined
  /**
   * Card C33〔2026-12-04 补〕: the per-session background task registry behind
   * run-command's `runInBackground`, `task-output` and `task-stop`. Absent →
   * the background tools answer `TASK_UNAVAILABLE` (they stay registered).
   */
  tasks?: TaskRegistrySource | undefined
}

/** The four batch-two tools, in builtin.md 清单 order. */
export function createSystemTools(options: SystemToolOptions = {}): Tool<unknown>[] {
  const runCommandOptions: RunCommandToolOptions = { execEnv: options.execEnv, tasks: options.tasks }
  const searchWebOptions: { search?: SearchEndpointConfig | undefined } = {
    search: options.search,
  }
  return [
    createRunCommandTool(runCommandOptions),
    createTodoTool(options.clock),
    createFetchTool(),
    createSearchWebTool(searchWebOptions),
    // card C33〔2026-12-04 补〕: always registered; unwired → TASK_UNAVAILABLE.
    createTaskOutputTool(options.tasks),
    createTaskStopTool(options.tasks),
  ]
}

/** Registers the four tools; duplicate names would throw (S-02 R1). */
export function registerSystemTools(registry: ToolRegistry, options: SystemToolOptions = {}): void {
  for (const tool of createSystemTools(options)) registry.register(tool)
}
