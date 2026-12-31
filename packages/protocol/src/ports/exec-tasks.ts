import { z } from 'zod'

/**
 * Background command contract (specs/tools/builtin.md「后台任务生命周期」,
 * card C33; design reference ZCode `apps/zcode-cli/docs/design/v2/tool/04-bash.md`
 * 「Bash timeout / background lifecycle」 — the design is taken from the doc,
 * the code is written fresh): `BackgroundExecPort` is the spawn/kill I/O
 * boundary of the per-session task registry, `TaskOutputReader` the byte-slice
 * reader of a task's output log. The agent core performs no process or file
 * I/O of its own — adapters implement both.
 */

/** Input of one background spawn. The registry allocates the ids and paths. */
export interface BackgroundExecInput {
  /** Registry-allocated task id (`task_` prefix); echoed on the handle. */
  taskId: string
  /** The shell command, run under the platform shell like `ExecPort.run`. */
  command: string
  /** Working directory (the session workspace root). */
  cwd: string
  /** Environment whitelist: exactly these variables reach the child. */
  env: Record<string, string>
  /**
   * Output log path. The implementation must create/open this file BEFORE
   * the process starts (ZCode: the returned path must be readable even when
   * the command has not written a byte yet) and merge stdout+stderr into it.
   */
  outputPath: string
}

/** Exit report of one background process. */
export interface BackgroundExecExit {
  /**
   * Exit code, or `128 + signal` when killed by a signal (the shell
   * convention; SIGTERM → 143, SIGKILL → 137).
   */
  exitCode: number
}

/** Handle of one spawned background process. */
export interface BackgroundExecHandle {
  /** The task id from the spawn input. */
  taskId: string
  /** Terminate the whole process tree (SIGTERM, then escalate to SIGKILL). */
  kill(): void
}

/**
 * The background exec port. `outputPathFor` resolves the canonical log path
 * for one task (the adapter owns the `<root>/tasks/<sessionId>/<taskId>.log`
 * layout; the path is pure data for the core — no I/O happens here). `spawn`
 * starts `command` detached from any turn: it returns synchronously with the
 * handle and reports the root process exit through `onExit` exactly once,
 * without waiting for grandchildren or pipe EOF. Killing via the handle or
 * closing the host is the caller's business — the port never kills on its own.
 */
export interface BackgroundExecPort {
  outputPathFor(sessionId: string, taskId: string): string
  spawn(input: BackgroundExecInput, onExit: (exit: BackgroundExecExit) => void): BackgroundExecHandle
  /**
   * 〔2026-12-29 补 · 安全审查〕 remove every log of the session (runtime
   * close): the logs are private session data and must not outlive it.
   */
  removeSession(sessionId: string): void
}

/** Result of one reader slice: a UTF-8 window of the log plus its full size. */
export interface TaskOutputRead {
  /** Decoded text of the `[offset, offset + limitBytes)` byte window. */
  text: string
  /** Full file size in bytes at read time. */
  totalBytes: number
  /** True when the window ends before the file's end. */
  truncated: boolean
}

/**
 * Byte-slice reader of a task output file (injected into the registry; the
 * core never touches the filesystem). A missing or unreadable file rejects —
 * the registry maps that onto its coded error.
 */
export interface TaskOutputReader {
  readSlice(outputPath: string, offsetBytes: number, limitBytes: number): Promise<TaskOutputRead>
}

/** Lifecycle status of one background task record. */
export const BackgroundTaskStatuses = ['running', 'completed', 'failed', 'cancelled'] as const
export type BackgroundTaskStatus = (typeof BackgroundTaskStatuses)[number]

export const BackgroundTaskStatusSchema = z.enum(BackgroundTaskStatuses)

/**
 * One registry record, verbatim as the tools and `GET …/tasks` return it
 * (specs/http/SPEC.md「BackgroundTask」). `exitCode`/`endedAt` are absent
 * until the task reaches a terminal status.
 */
export const BackgroundTaskSchema = z.object({
  taskId: z.string(),
  sessionId: z.string(),
  toolCallId: z.string(),
  command: z.string(),
  status: BackgroundTaskStatusSchema,
  exitCode: z.number().optional(),
  startedAt: z.string(),
  endedAt: z.string().optional(),
  outputPath: z.string(),
  summary: z.string(),
})
export type BackgroundTask = z.infer<typeof BackgroundTaskSchema>

/**
 * A record plus the read window of its output file — the shape shared by the
 * `task-output` tool output and `GET …/tasks/:taskId/output` (specs/http
 * 「TaskOutput」). `exitCode` is optional here for the same reason.
 */
export const TaskOutputViewSchema = BackgroundTaskSchema.extend({
  totalBytes: z.number(),
  offset: z.number(),
  text: z.string(),
  truncated: z.boolean(),
})
export type TaskOutputView = z.infer<typeof TaskOutputViewSchema>

/** `{items, nextCursor}` list envelope over task records (HTTP convention). */
export const BackgroundTaskListSchema = z.object({
  items: z.array(BackgroundTaskSchema),
  nextCursor: z.null(),
})
export type BackgroundTaskList = z.infer<typeof BackgroundTaskListSchema>
