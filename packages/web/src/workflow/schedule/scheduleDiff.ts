/*
 * The R19/R24 schedule diff (card W5): compares the dialog's draft against
 * the existing schedule and returns the PATCH body carrying only the changed
 * fields (S-11 R19 partial update). `changed` is also true while the draft's
 * trigger does not parse, so a disabled save button never blocks the error
 * feedback — the submit path validates first and refuses client-side.
 * Values compare deep-equal (the draft rebuilds the trigger object, so key
 * order alone must not mark it changed).
 */
import type { JsonValue, SandboxLevel, Schedule, ScheduleTrigger, UpdateScheduleBody } from '@infinia/v2-protocol'

export interface ScheduleDraft {
  name: string
  workflowId: string
  /** null while the trigger fields do not build a valid trigger. */
  trigger: ScheduleTrigger | null
  /** undefined = the draft carries no input (cleared or never set). */
  input: JsonValue | undefined
  sandbox: SandboxLevel
  enabled: boolean
}

export interface ScheduleDiff {
  /** True when the PATCH body is non-empty or the trigger is invalid. */
  changed: boolean
  /** The partial-update body; empty when nothing changed. */
  body: UpdateScheduleBody
}

/** Deep JSON equality; key order is irrelevant, undefined ≡ absent. */
export function jsonEquals(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  const recordB = b as Record<string, unknown>
  return keysA.every((key) =>
    Object.prototype.hasOwnProperty.call(b, key) ? jsonEquals((a as Record<string, unknown>)[key], recordB[key]) : false,
  )
}

/** The dialog's default sandbox when the schedule carries none. */
export const DEFAULT_SCHEDULE_SANDBOX: SandboxLevel = 'read-only'

export function scheduleChanges(schedule: Schedule, draft: ScheduleDraft): ScheduleDiff {
  const body: UpdateScheduleBody = {}
  if (draft.name !== schedule.name) body.name = draft.name
  if (draft.workflowId !== schedule.workflowId) body.workflowId = draft.workflowId
  if (draft.trigger !== null && !jsonEquals(draft.trigger, schedule.trigger)) body.trigger = draft.trigger
  if (!jsonEquals(draft.input ?? null, schedule.input ?? null)) {
    // A cleared input clears the field on the server: JSON null is a value.
    body.input = draft.input === undefined ? null : draft.input
  }
  if (draft.sandbox !== (schedule.sandbox ?? DEFAULT_SCHEDULE_SANDBOX)) body.sandbox = draft.sandbox
  if (draft.enabled !== schedule.enabled) body.enabled = draft.enabled
  return { changed: Object.keys(body).length > 0 || draft.trigger === null, body }
}
