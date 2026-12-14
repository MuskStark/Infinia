/**
 * Stale-todo reminder cadence (S-01 R39〔2026-12-04 补〕, design reference:
 * ZCode `loop/meta-user-context.md`「Todo reminder cadence」): a per-turn
 * counter of completed model steps compared against the todo list's last
 * write. Ten stale steps inject ONE model-visible `<system-reminder>` into
 * the next tool result — never a frame, never a hard stop. The last-write
 * fact arrives through the optional `todoLastChangedAt` dep: the machine has
 * no access to the todo store (`todo:<sessionId>` key under the host's
 * StorePort), so the host reports the timestamp.
 */

/** Completed stale model steps before the reminder fires (R39). */
export const TODO_STALE_STEPS = 10

/** The model-visible reminder appended to the tool result content (R39). */
export const TODO_STALE_REMINDER =
  '<system-reminder>Todo list is stale (10 steps since last update). Update it with the todo tool if the plan changed.</system-reminder>'

/** The host-side dep: when the session's todo list was last written. */
export type TodoLastChangedAt = () => Promise<string | number | null>

/** The cadence state of one active turn (fresh per turn). */
export interface TodoCadence {
  /** Completion times (clock ms) of this turn's completed model steps. */
  stepCompletedAt: number[]
  /** The reminder already fired this turn — at most once (R39). */
  fired: boolean
}

export function newTodoCadence(): TodoCadence {
  return { stepCompletedAt: [], fired: false }
}

/** Records one completed model step (its results are backfilled, R39). */
export function recordStepCompleted(cadence: TodoCadence, atMs: number): void {
  cadence.stepCompletedAt.push(atMs)
}

/**
 * The reminder for the next tool result, or null. Fires when at least
 * {@link TODO_STALE_STEPS} steps completed strictly AFTER the last todo
 * write and not yet this turn; a null/unparseable timestamp never fires.
 */
export async function todoStaleReminderOf(
  cadence: TodoCadence,
  lastChangedAt: TodoLastChangedAt | undefined,
): Promise<string | null> {
  if (lastChangedAt === undefined || cadence.fired) return null
  const staleSteps = countStaleSteps(cadence.stepCompletedAt, await lastChangedAt())
  if (staleSteps < TODO_STALE_STEPS) return null
  cadence.fired = true
  return TODO_STALE_REMINDER
}

/** Completed steps whose completion time lies after the last write. */
function countStaleSteps(stepTimes: readonly number[], lastChanged: string | number | null): number {
  const changedAt = timestampOf(lastChanged)
  if (changedAt === null) return 0
  let count = 0
  for (const at of stepTimes) {
    if (at > changedAt) count += 1
  }
  return count
}

/** number passthrough, ISO string parse, null/unparseable → null. */
function timestampOf(value: string | number | null): number | null {
  if (value === null) return null
  const ms = typeof value === 'number' ? value : Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}
