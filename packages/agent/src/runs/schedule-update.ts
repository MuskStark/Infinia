import type { Clock, JsonValue, Schedule, ScheduleTrigger, StorePort, UpdateScheduleBody } from '@infinia/v2-protocol'

import { nextFireAt } from './next-fire.js'
import {
  SCHEDULES_ITEM_PREFIX,
  decodeStoredSchedule,
  projectSchedule,
  type StoredSchedule,
} from './schedule-record.js'
import { ScheduleError, validateTrigger } from './trigger-validation.js'

/**
 * The R19 schedule partial update (S-11 R19〔2026-12-14 修订〕, card W2),
 * kept apart from `schedule-service.ts` (which stays the CRUD/delivery
 * orchestration surface — the 500-line rule). `PATCH /schedules/:id` carries
 * any of `name`/`trigger`/`workflowId`/`input`/`sandbox`/`enabled`; absent
 * fields keep their stored values. Any actual change recomputes
 * `nextFireAt` from now (S-11 R3's re-enable semantics — a disabled or
 * expired schedule has no next beat). A patched `once` trigger whose `at`
 * already passed answers `UNPROCESSABLE_SCHEDULE_INVALID`; an unknown
 * `workflowId` answers `INVALID_WORKFLOW_ID`; re-enabling a fired `once`
 * schedule still refuses with `UNPROCESSABLE_SCHEDULE_EXPIRED` (R8/E4).
 */

/** Everything the update needs (structurally the ScheduleService internals). */
export interface ScheduleUpdateDeps {
  store: StorePort
  clock: Clock
  /** The R16/R19 reference check for a patched `workflowId`. */
  workflowExists: (workflowId: string) => Promise<boolean>
}

export async function applyScheduleUpdate(
  deps: ScheduleUpdateDeps,
  scheduleId: string,
  patch: UpdateScheduleBody,
): Promise<Schedule> {
  const stored = decodeStoredSchedule(await deps.store.get(SCHEDULES_ITEM_PREFIX + scheduleId))
  if (stored === null) {
    throw new ScheduleError('SCHEDULE_NOT_FOUND', `no schedule named "${scheduleId}" is recorded`)
  }
  const nowMs = deps.clock.now()
  if (patch.trigger !== undefined) validateUpdatedTrigger(patch.trigger, nowMs)
  if (patch.workflowId !== undefined && !(await deps.workflowExists(patch.workflowId))) {
    throw new ScheduleError(
      'INVALID_WORKFLOW_ID',
      `schedule references a workflow that does not exist ("${patch.workflowId}")`,
      { path: 'workflowId' },
    )
  }
  const merged = mergePatch(stored, patch)
  if (patch.enabled === true && stored.expired) {
    throw new ScheduleError(
      'UNPROCESSABLE_SCHEDULE_EXPIRED',
      `schedule "${scheduleId}" fired its one-shot trigger and is expired`,
    )
  }
  if (!changed(stored, patch)) return projectSchedule(stored)
  // Any change recomputes the next beat from now (R19) — unless the schedule
  // is (or just became) disabled or expired, which carry no next beat.
  if (merged.enabled && !merged.expired) {
    const next = nextFireAt(merged.trigger, nowMs)
    if (next === null) delete merged.nextFireAt
    else merged.nextFireAt = new Date(next).toISOString()
  } else {
    delete merged.nextFireAt
  }
  await deps.store.set(SCHEDULES_ITEM_PREFIX + scheduleId, merged as unknown as JsonValue)
  return projectSchedule(merged)
}

/**
 * The R19 trigger validation: `once` in the past is the 422
 * `UNPROCESSABLE_SCHEDULE_INVALID` (not the create path's 400); every other
 * kind rides the unchanged 校验表 (`INVALID_BODY` per rule).
 */
function validateUpdatedTrigger(trigger: ScheduleTrigger, nowMs: number): void {
  if (trigger.kind !== 'once') {
    validateTrigger(trigger, nowMs)
    return
  }
  const at = Date.parse(trigger.at)
  if (Number.isNaN(at)) {
    throw new ScheduleError('INVALID_BODY', 'trigger.at must be an ISO-8601 UTC datetime', { path: 'trigger.at' })
  }
  if (at <= nowMs) {
    throw new ScheduleError('UNPROCESSABLE_SCHEDULE_INVALID', 'trigger.at is already in the past', {
      path: 'trigger.at',
    })
  }
}

/** Partial merge: every absent field keeps its stored value (R19). */
function mergePatch(stored: StoredSchedule, patch: UpdateScheduleBody): StoredSchedule {
  const merged: StoredSchedule = { ...stored }
  if (patch.name !== undefined) merged.name = patch.name
  if (patch.trigger !== undefined) merged.trigger = patch.trigger
  if (patch.workflowId !== undefined) merged.workflowId = patch.workflowId
  if (patch.input !== undefined) merged.input = patch.input
  if (patch.sandbox !== undefined) merged.sandbox = patch.sandbox
  if (patch.enabled !== undefined) merged.enabled = patch.enabled
  return merged
}

/** True when the patch carries a field whose value differs from the stored one. */
function changed(stored: StoredSchedule, patch: UpdateScheduleBody): boolean {
  return (
    (patch.name !== undefined && patch.name !== stored.name) ||
    (patch.trigger !== undefined && !sameJson(patch.trigger, stored.trigger)) ||
    (patch.workflowId !== undefined && patch.workflowId !== stored.workflowId) ||
    (patch.input !== undefined && !sameJson(patch.input, stored.input)) ||
    (patch.sandbox !== undefined && patch.sandbox !== stored.sandbox) ||
    (patch.enabled !== undefined && patch.enabled !== stored.enabled)
  )
}

/** JSON equality for the passthrough trigger/input values. */
function sameJson(left: JsonValue, right: JsonValue | undefined): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}
