import type {
  BackgroundExecHandle,
  BackgroundExecPort,
  BackgroundTask,
  Clock,
  TaskOutputReader,
  TaskOutputView,
} from '@infinia/v2-protocol'

import {
  DEFAULT_TASK_OUTPUT_LIMIT_BYTES,
  MAX_RUNNING_TASKS,
  MAX_TASK_OUTPUT_LIMIT_BYTES,
  MAX_TASK_RECORDS,
  TASK_ERROR_CODES,
  TASK_NOTIFICATION_TAIL_CHARS,
  TaskRegistryError,
} from './types.js'
import type { TaskRegistry, TaskStartInput, TaskStartResult } from './types.js'

/**
 * Per-session background task registry (specs/tools/builtin.md「后台任务生命
 * 周期」, card C33): records one entry per background command, drives the
 * injected `BackgroundExecPort` (spawn/kill I/O boundary — this file does no
 * process or filesystem I/O) and reads output slices through the injected
 * `TaskOutputReader`. Limits: 3 concurrent running tasks, 20 records with the
 * oldest finished dropped. Terminal states: exit 0 → `completed`, non-zero →
 * `failed`, stopped/killed → `cancelled` (a late exit report only backfills
 * the exit code).
 */

/** Internal record: the exposed fields plus the live handle and start ms. */
interface InternalTask {
  record: BackgroundTask
  handle: BackgroundExecHandle
  startedAtMs: number
}

export interface TaskRegistryOptions {
  sessionId: string
  exec: BackgroundExecPort
  reader: TaskOutputReader
  clock: Clock
  /**
   * Called once per task after it reaches a terminal state, with the final
   * record and the wake-tail text (last ≤800 chars of the log, or the
   * failure marker when unreadable). This is the completion-wake hook
   * (specs/turn/SPEC.md R42); it must not throw into the registry.
   */
  onFinished?: (record: BackgroundTask, tail: string) => void
}

const READ_FAILED_MARKER = '(could not read the output file)'

export class TaskRegistryImpl implements TaskRegistry {
  private readonly tasks = new Map<string, InternalTask>()
  private counter = 0

  constructor(private readonly options: TaskRegistryOptions) {}

  start(input: TaskStartInput): TaskStartResult {
    if (this.runningCount() >= MAX_RUNNING_TASKS) {
      throw new TaskRegistryError(
        TASK_ERROR_CODES.limit,
        `the session already has ${String(MAX_RUNNING_TASKS)} background tasks running; stop one with task-stop or wait for one to finish`,
      )
    }
    this.dropOldestFinished()
    const taskId = `task_${String((this.counter += 1))}`
    const startedAtMs = this.options.clock.now()
    // The port owns the log layout; the path is data the registry only records.
    const outputPath = this.options.exec.outputPathFor(this.options.sessionId, taskId)
    const record: BackgroundTask = {
      taskId,
      sessionId: this.options.sessionId,
      toolCallId: input.toolCallId,
      command: input.command,
      status: 'running',
      startedAt: new Date(startedAtMs).toISOString(),
      outputPath,
      summary: `running ${input.command.slice(0, 100)}`,
    }
    const handle = this.options.exec.spawn(
      { taskId, command: input.command, cwd: input.cwd, env: input.env, outputPath },
      (exit) => this.onExit(taskId, exit.exitCode),
    )
    this.tasks.set(taskId, { record, handle, startedAtMs })
    return { taskId, status: 'running', outputPath }
  }

  get(taskId: string): BackgroundTask {
    const task = this.tasks.get(taskId)
    if (task === undefined) {
      throw new TaskRegistryError(TASK_ERROR_CODES.notFound, `no background task '${taskId}' in this session`)
    }
    return { ...task.record }
  }

  list(): BackgroundTask[] {
    return [...this.tasks.values()].map((task) => ({ ...task.record })).reverse()
  }

  async readOutput(taskId: string, offsetBytes: number, limitBytes: number): Promise<TaskOutputView> {
    const task = this.tasks.get(taskId)
    if (task === undefined) {
      throw new TaskRegistryError(TASK_ERROR_CODES.notFound, `no background task '${taskId}' in this session`)
    }
    const offset = Math.max(0, Math.trunc(offsetBytes))
    const limit = Math.min(MAX_TASK_OUTPUT_LIMIT_BYTES, Math.max(1, Math.trunc(limitBytes || DEFAULT_TASK_OUTPUT_LIMIT_BYTES)))
    let read
    try {
      read = await this.options.reader.readSlice(task.record.outputPath, offset, limit)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new TaskRegistryError(TASK_ERROR_CODES.outputUnavailable, `the output file of '${taskId}' could not be read: ${reason}`)
    }
    return {
      ...task.record,
      totalBytes: read.totalBytes,
      offset,
      text: read.text,
      truncated: read.truncated,
    }
  }

  stop(taskId: string): BackgroundTask {
    const task = this.tasks.get(taskId)
    if (task === undefined) {
      throw new TaskRegistryError(TASK_ERROR_CODES.notFound, `no background task '${taskId}' in this session`)
    }
    if (task.record.status === 'running') {
      task.record = {
        ...task.record,
        status: 'cancelled',
        endedAt: new Date(this.options.clock.now()).toISOString(),
        summary: `stopped ${task.record.command.slice(0, 100)}`,
      }
      task.handle.kill()
    }
    return { ...task.record }
  }

  killAll(): void {
    for (const [taskId] of this.tasks) this.stop(taskId)
  }

  /** Running record count — the TASK_LIMIT basis (finished tasks are free). */
  private runningCount(): number {
    let count = 0
    for (const task of this.tasks.values()) {
      if (task.record.status === 'running') count += 1
    }
    return count
  }

  /** Keeps at most 19 records so the next start always fits under 20. */
  private dropOldestFinished(): void {
    while (this.tasks.size >= MAX_TASK_RECORDS) {
      const oldestFinished = [...this.tasks.values()].find((task) => task.record.status !== 'running')
      if (oldestFinished === undefined) break
      this.tasks.delete(oldestFinished.record.taskId)
    }
  }

  /** Exit report: settle the record, then fire the wake hook once. */
  private onExit(taskId: string, exitCode: number): void {
    const task = this.tasks.get(taskId)
    if (task === undefined) return
    if (task.record.status === 'running') {
      this.tasks.set(taskId, {
        ...task,
        record: {
          ...task.record,
          status: exitCode === 0 ? 'completed' : 'failed',
          exitCode,
          endedAt: new Date(this.options.clock.now()).toISOString(),
          summary: `ran ${task.record.command.slice(0, 100)} (exit ${String(exitCode)})`,
        },
      })
    } else {
      // Cancelled/already settled: only the exit code is backfilled.
      this.tasks.set(taskId, { ...task, record: { ...task.record, exitCode } })
    }
    const settled = this.tasks.get(taskId)
    if (settled === undefined || this.options.onFinished === undefined) return
    void this.readTail(settled.record.outputPath).then((tail) => {
      const final = this.tasks.get(taskId)?.record
      if (final !== undefined) this.options.onFinished?.(final, tail)
    })
  }

  /** Last ≤800 chars of the log; a read failure degrades to the marker. */
  private async readTail(outputPath: string): Promise<string> {
    try {
      const probe = await this.options.reader.readSlice(outputPath, 0, 1)
      if (probe.totalBytes <= TASK_NOTIFICATION_TAIL_CHARS) {
        const whole = await this.options.reader.readSlice(outputPath, 0, TASK_NOTIFICATION_TAIL_CHARS)
        return whole.text
      }
      const tail = await this.options.reader.readSlice(
        outputPath,
        probe.totalBytes - TASK_NOTIFICATION_TAIL_CHARS,
        TASK_NOTIFICATION_TAIL_CHARS,
      )
      return tail.text
    } catch {
      return READ_FAILED_MARKER
    }
  }
}

/** Builder mirroring the other core services' factory style. */
export function createTaskRegistry(options: TaskRegistryOptions): TaskRegistryImpl {
  return new TaskRegistryImpl(options)
}
