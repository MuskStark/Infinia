import type { BackgroundTask, Logger, SessionStatus, TurnInput } from '@infinia/v2-protocol'

/**
 * Background-task completion wake (specs/turn/SPEC.md R42, card C33; design
 * reference ZCode `apps/zcode-cli/docs/design/v2/loop/runtime-command-queue-plan.md`
 * Phase 3「Task-Notification Command Mode」 — notification commands wake an
 * idle runtime and wait behind an active prompt; the design is taken from the
 * doc, the code is written fresh). The registry fires the waker once per
 * finished task with the final record and the output tail; the waker either
 * starts exactly one notification turn (idle session, no later user input),
 * queues through the machine's existing queue (busy), or gives up silently
 * (the user spoke later). No new event types, no `TurnInput` fields: the
 * notification text itself is the turn input.
 */

/** The host seam the session orchestrator provides per runtime. */
export interface TaskWakeHost {
  /** Live machine status (`idle` = wake may start a turn). */
  status(): SessionStatus
  /** The machine's queue entrance (busy path; throws UNPROCESSABLE_SESSION_IDLE when idle). */
  queue(input: TurnInput): void
  /**
   * The idle path: starts the notification turn through the session service
   * (no auto-title, no user-turn timestamp). Throws when the model cannot be
   * resolved or the session flipped busy.
   */
  startNotificationTurn(input: TurnInput): void
  /** Acceptance time of the last user-entered turn; `null` when none yet. */
  lastUserTurnAtMs(): number | null
  now(): number
  log?: Logger | undefined
}

/** The verbatim wake text (R42; `<tail>` is the last ≤800 chars of the log). */
export function taskNotificationText(record: BackgroundTask, tail: string): string {
  const code = record.exitCode === undefined ? 0 : record.exitCode
  return `<task-notification>Background command "${record.command}" (task ${record.taskId}) finished with exit code ${String(code)}. Output tail: ${tail}.</task-notification>`
}

/** Coded-carrier probe (`error.code === code`) for the fallback decisions. */
function hasCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === code
}

/**
 * Builds the single delivery callback the registry's `onFinished` hook calls.
 * Delivery happens once per task (the registry guarantees the single call);
 * a decision followed by an entry flip (idle→busy / busy→idle) retries once
 * through the other branch, and a second failure is logged and dropped.
 */
export function createTaskCompletionWaker(host: TaskWakeHost): (record: BackgroundTask, tail: string) => void {
  return (record, tail) => {
    // The user spoke after the task started: no notification turn — the model
    // or user can read the output through task-output (R42).
    const lastUser = host.lastUserTurnAtMs()
    if (lastUser !== null && lastUser > Date.parse(record.startedAt)) return
    const input: TurnInput = { text: taskNotificationText(record, tail) }
    if (host.status() === 'idle') {
      try {
        host.startNotificationTurn(input)
        return
      } catch (error) {
        if (!hasCode(error, 'SESSION_BUSY')) {
          host.log?.warn('background task notification could not start a turn', {
            taskId: record.taskId,
            message: error instanceof Error ? error.message : String(error),
          })
          return
        }
      }
    }
    try {
      host.queue(input)
    } catch (error) {
      if (hasCode(error, 'UNPROCESSABLE_SESSION_IDLE')) {
        // Busy flipped to idle between the decision and the queue entrance.
        try {
          host.startNotificationTurn(input)
          return
        } catch (startError) {
          host.log?.warn('background task notification could not start a turn', {
            taskId: record.taskId,
            message: startError instanceof Error ? startError.message : String(startError),
          })
          return
        }
      }
      host.log?.warn('background task notification could not be queued', {
        taskId: record.taskId,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
}
