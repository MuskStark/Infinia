import type {
  BackgroundExecExit,
  BackgroundExecHandle,
  BackgroundExecInput,
  BackgroundExecPort,
  TaskOutputRead,
  TaskOutputReader,
} from '../exec-tasks.js'

/** Recorded spawn of the fake background exec port. */
export interface BackgroundSpawnCall {
  input: BackgroundExecInput
}

/**
 * Programmable `BackgroundExecPort` (card C33 tests): spawns are recorded and
 * assigned handles; tests settle a task by calling `exit`, which fires the
 * spawn's `onExit` callback exactly once. `kill()` marks the handle killed
 * and reports a SIGTERM exit (143) unless the task was already settled.
 */
export class FakeBackgroundExecPort implements BackgroundExecPort {
  readonly calls: BackgroundSpawnCall[] = []
  readonly handles: BackgroundExecHandle[] = []
  /** Ids passed to `kill()` (registry killAll assertions). */
  readonly killedIds: string[] = []
  /** Sessions passed to `removeSession()` (teardown assertions). */
  readonly removedSessions: string[] = []

  private readonly callbacks: Array<(exit: BackgroundExecExit) => void> = []
  private readonly settled = new Set<string>()

  outputPathFor(sessionId: string, taskId: string): string {
    return `/data/tasks/${sessionId}/${taskId}.log`
  }

  removeSession(sessionId: string): void {
    this.removedSessions.push(sessionId)
  }

  spawn(input: BackgroundExecInput, onExit: (exit: BackgroundExecExit) => void): BackgroundExecHandle {
    this.calls.push({ input })
    this.callbacks.push(onExit)
    const settled = this.settled
    const killedIds = this.killedIds
    const handle: BackgroundExecHandle = {
      taskId: input.taskId,
      kill(): void {
        killedIds.push(input.taskId)
        if (settled.has(input.taskId)) return
        settled.add(input.taskId)
        onExit({ exitCode: 143 })
      },
    }
    this.handles.push(handle)
    return handle
  }

  /** Settle one running task with the given exit code (fires `onExit`). */
  exit(taskId: string, exitCode = 0): void {
    const index = this.calls.findIndex((call) => call.input.taskId === taskId)
    if (index === -1 || this.settled.has(taskId)) return
    this.settled.add(taskId)
    const callback = this.callbacks[index]
    if (callback !== undefined) callback({ exitCode })
  }

  /** Whether the port already reported an exit for the task. */
  isSettled(taskId: string): boolean {
    return this.settled.has(taskId)
  }
}

/**
 * Programmable `TaskOutputReader`: answers every slice from one in-memory
 * `file` string; `failWith` makes every read reject (unreadable-file paths).
 */
export class FakeTaskOutputReader implements TaskOutputReader {
  constructor(
    public file: string = '',
    public failWith: Error | null = null,
  ) {}

  readonly reads: Array<{ outputPath: string; offsetBytes: number; limitBytes: number }> = []

  async readSlice(outputPath: string, offsetBytes: number, limitBytes: number): Promise<TaskOutputRead> {
    this.reads.push({ outputPath, offsetBytes, limitBytes })
    if (this.failWith !== null) throw this.failWith
    const bytes = Buffer.from(this.file, 'utf8')
    const start = Math.max(0, Math.min(offsetBytes, bytes.length))
    const end = Math.min(bytes.length, start + Math.max(0, limitBytes))
    return { text: bytes.subarray(start, end).toString('utf8'), totalBytes: bytes.length, truncated: end < bytes.length }
  }
}
