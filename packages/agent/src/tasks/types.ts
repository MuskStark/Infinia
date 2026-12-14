import type { BackgroundTask, BackgroundExecPort, TaskOutputReader, TaskOutputView } from '@infinia/v2-protocol'

/**
 * Contracts of the per-session background task registry (specs/tools/builtin.md
 * 「后台任务生命周期」, card C33; design reference ZCode `apps/zcode-cli/docs/
 * design/v2/tool/04-bash.md`「Bash timeout / background lifecycle」). The
 * registry records one entry per background command and drives the injected
 * `BackgroundExecPort` — the agent core performs no process or file I/O.
 */

/** What a tool hands the registry when starting one background command. */
export interface TaskStartInput {
  /** The launching tool call (recorded for the timeline). */
  toolCallId: string
  /** The shell command, run verbatim. */
  command: string
  /** Environment whitelist passed through to the port. */
  env: Record<string, string>
  /** Working directory (the session workspace root). */
  cwd: string
}

/** The immediate result of `TaskRegistry.start` — the tool returns it as-is. */
export interface TaskStartResult {
  taskId: string
  status: 'running'
  outputPath: string
}

/** Coded error of the task registry (tool error codes, builtin.md). */
export const TASK_ERROR_CODES = {
  /** More than `MAX_RUNNING_TASKS` concurrent background tasks. */
  limit: 'TASK_LIMIT',
  /** Unknown task id in this session's registry. */
  notFound: 'TASK_NOT_FOUND',
  /** No `BackgroundExecPort`/registry is wired (configuration gap). */
  unavailable: 'TASK_UNAVAILABLE',
  /** The output log could not be read at query time. */
  outputUnavailable: 'TASK_OUTPUT_UNAVAILABLE',
} as const

export class TaskRegistryError extends Error {
  readonly code: (typeof TASK_ERROR_CODES)[keyof typeof TASK_ERROR_CODES]

  constructor(code: TaskRegistryError['code'], message: string) {
    super(message)
    this.name = 'TaskRegistryError'
    this.code = code
  }
}

/**
 * Read/write view of one session's registry. The tool factories take a
 * {@link TaskRegistrySource} (the plan-mode `portFor` pattern): the registry
 * is shared across sessions, so each call resolves its own registry from the
 * `ToolContext.sessionId`.
 */
export interface TaskRegistry {
  /** Starts one background command; throws `TASK_LIMIT` at the 4th concurrent. */
  start(input: TaskStartInput): TaskStartResult
  /** One record; throws `TASK_NOT_FOUND` for unknown ids. */
  get(taskId: string): BackgroundTask
  /** All records, newest first. */
  list(): BackgroundTask[]
  /** Record + byte-slice read of the output log. */
  readOutput(taskId: string, offsetBytes: number, limitBytes: number): Promise<TaskOutputView>
  /** Kills a running task (→ `cancelled`); idempotent on finished records. */
  stop(taskId: string): BackgroundTask
  /** Kills every running task (session runtime close). */
  killAll(): void
}

/** Per-session lookup the tool factories take; `undefined` = not wired. */
export interface TaskRegistrySource {
  registryFor(sessionId: string): TaskRegistry | undefined
}

/** Registry limits (builtin.md: 3 running / 20 records per session). */
export const MAX_RUNNING_TASKS = 3
export const MAX_TASK_RECORDS = 20

/** Wake-tail budget: the notification text carries at most this many chars. */
export const TASK_NOTIFICATION_TAIL_CHARS = 800

/** Default and cap of the byte window `task-output` reads. */
export const DEFAULT_TASK_OUTPUT_LIMIT_BYTES = 8_192
export const MAX_TASK_OUTPUT_LIMIT_BYTES = 65_536
