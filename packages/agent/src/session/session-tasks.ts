import type {
  BackgroundExecPort,
  BackgroundTask,
  Clock,
  Logger,
  TaskOutputReader,
  TaskOutputView,
  TurnInput,
} from '@infinia/v2-protocol'

import { createTaskRegistry, TASK_ERROR_CODES, TaskRegistryError } from '../tasks/index.js'
import type { TaskRegistry } from '../tasks/index.js'
import { SessionError } from './errors.js'
import { errorMessage } from '../turn/frames.js'
import { createTaskCompletionWaker } from '../notifications/task-wake.js'
import type { TaskWakeHost } from '../notifications/task-wake.js'
import type { SessionRuntime, SessionServiceOptions } from './session-wiring.js'

export type { TaskWakeHost } from '../notifications/task-wake.js'

/**
 * Per-session background task hub of the session orchestrator (card C33,
 * specs/tools/builtin.md「后台任务生命周期」+ specs/turn/SPEC.md R42): one
 * `TaskRegistry` per session runtime over the injected `BackgroundExecPort` /
 * `TaskOutputReader`, the R42 completion waker bound to the session's turn
 * machine, the user-turn timestamps the waker's "the user spoke later" check
 * reads, and the notification-turn start. Extracted from
 * `service-orchestrator.ts` so that file stays under the 500-line gate (card
 * C26 precedent); the service keeps thin delegations.
 */

/** What the hub needs from the service: clock, log and the runtime map. */
export interface SessionTaskHubDeps {
  clock: Clock
  logger: Logger
  exec: BackgroundExecPort
  reader: TaskOutputReader
  /** The orchestrator's live runtime record (machine + logger per session). */
  runtimes: Map<string, SessionRuntime>
}

/** Default window of the output slice (tool, service and route share it). */
export const TASK_OUTPUT_DEFAULT_LIMIT = 8_192

export class SessionTaskHub {
  private readonly registries = new Map<string, TaskRegistry>()
  private readonly lastUserTurn = new Map<string, number>()
  /** Sessions whose runtime was closed: no wake may fire for their tasks. */
  private readonly dropped = new Set<string>()

  constructor(private readonly deps: SessionTaskHubDeps) {}

  /** Creates the session's registry + waker; called at runtime registration. */
  ensure(sessionId: string): TaskRegistry {
    const existing = this.registries.get(sessionId)
    if (existing !== undefined) return existing
    this.dropped.delete(sessionId)
    const registry = createTaskRegistry({
      sessionId,
      exec: this.deps.exec,
      reader: this.deps.reader,
      clock: this.deps.clock,
      onFinished: (record, tail) => this.deliver(sessionId, record, tail),
    })
    this.registries.set(sessionId, registry)
    return registry
  }

  /** The session's registry; `undefined` when the session is unknown/gone. */
  registryFor(sessionId: string): TaskRegistry | undefined {
    return this.registries.get(sessionId)
  }

  /** Marks a user-entered turn (start/steer/queue/edit acceptance, R42). */
  markUserTurn(sessionId: string, atMs: number): void {
    this.lastUserTurn.set(sessionId, atMs)
  }

  lastUserTurnAtMs(sessionId: string): number | null {
    return this.lastUserTurn.get(sessionId) ?? null
  }

  /** All records, newest first (specs/http R44). */
  list(sessionId: string): BackgroundTask[] {
    return this.registries.get(sessionId)?.list() ?? []
  }

  /** Record + output slice; coded errors surface to tool and route alike. */
  async output(sessionId: string, taskId: string, offset?: number, limit?: number): Promise<TaskOutputView> {
    const registry = this.registries.get(sessionId)
    if (registry === undefined) {
      throw new TaskRegistryError(TASK_ERROR_CODES.notFound, `no background task '${taskId}' in this session`)
    }
    return registry.readOutput(taskId, offset ?? 0, limit ?? TASK_OUTPUT_DEFAULT_LIMIT)
  }

  /**
   * Kills one task through the session's registry (specs/http R45, card W3):
   * the same `stop` the `task-stop` tool serves — running → `cancelled`, the
   * process tree killed by the port, idempotent on finished records; coded
   * errors surface to the route as 404 TASK_NOT_FOUND.
   */
  stop(sessionId: string, taskId: string): BackgroundTask {
    const registry = this.registries.get(sessionId)
    if (registry === undefined) {
      throw new TaskRegistryError(TASK_ERROR_CODES.notFound, `no background task '${taskId}' in this session`)
    }
    return registry.stop(taskId)
  }

  /**
   * The R42 idle path: starts the notification turn WITHOUT the user-side
   * side effects — no R27 auto-title, no user-turn timestamp. The input is
   * the wake's `{text, origin:"notification"}` verbatim 〔2026-12-30 补 ·
   * 安全审查〕: the machine derives the unattended flag (specs/permission
   * R26) from the origin. Synchronous failures (no model, flipped busy)
   * propagate to the waker; async turn failures are logged here.
   */
  startNotificationTurn(sessionId: string, input: TurnInput): void {
    const runtime = this.deps.runtimes.get(sessionId)
    if (runtime === undefined) {
      throw new SessionError('SESSION_NOT_FOUND', `session '${sessionId}' not found`)
    }
    void runtime.machine.start(input).catch((error: unknown) => {
      runtime.logger.warn('background task notification turn failed', {
        sessionId,
        message: errorMessage(error),
      })
    })
  }

  /** Runtime close: kill every running task and forget the session. A close
   * kill must not wake the session it just tore down (R42: the wake exists
   * for the session's follow-up; there is none after deletion). */
  async drop(sessionId: string): Promise<void> {
    this.dropped.add(sessionId)
    this.registries.get(sessionId)?.killAll()
    this.registries.delete(sessionId)
    this.lastUserTurn.delete(sessionId)
    // 〔2026-12-29 补 · 安全审查〕 the session's task logs are private
    // session data: they go with the session (they used to persist forever).
    this.deps.exec.removeSession(sessionId)
  }

  /** The per-runtime waker seam (R42 host) over the live machine. */
  private wakeSeam(sessionId: string): TaskWakeHost | null {
    const runtime = this.deps.runtimes.get(sessionId)
    if (runtime === undefined) return null
    return {
      status: () => runtime.machine.status,
      queue: (input) => runtime.machine.queue(input),
      startNotificationTurn: (input) => this.startNotificationTurn(sessionId, input),
      lastUserTurnAtMs: () => this.lastUserTurnAtMs(sessionId),
      now: () => this.deps.clock.now(),
      log: runtime.logger,
    }
  }

  /** R42 delivery: skip for closed sessions, otherwise wake exactly once. */
  private deliver(sessionId: string, record: BackgroundTask, tail: string): void {
    if (this.dropped.has(sessionId)) return
    const seam = this.wakeSeam(sessionId)
    if (seam === null) return
    createTaskCompletionWaker(seam)(record, tail)
  }
}

/** Builds the hub when the composition root wired the background ports. */
export function createSessionTaskHub(
  options: SessionServiceOptions,
  clock: Clock,
  logger: Logger,
  runtimes: Map<string, SessionRuntime>,
): SessionTaskHub | null {
  if (options.backgroundExec === undefined || options.taskOutputReader === undefined) return null
  return new SessionTaskHub({ clock, logger, exec: options.backgroundExec, reader: options.taskOutputReader, runtimes })
}
