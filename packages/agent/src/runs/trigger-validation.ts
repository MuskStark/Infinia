import type { ScheduleTrigger } from '@infinia/v2-protocol'

import { parseCron, type CronProblem } from './cron.js'
import { WorkflowError } from '../workflow/run-store.js'

/**
 * The S-11 trigger validation table (校验表, card R2.9) and the delivery
 * failure → audit code mapping (R6). Kept apart from the service so the
 * service file stays a CRUD/delivery orchestration surface.
 */

/**
 * Coded schedule-domain errors; `details` carries `path` and cron `problems`.
 * `UNPROCESSABLE_SCHEDULE_INVALID` is the R19 partial-update code for a
 * patched `once` trigger whose `at` already passed (422); `INVALID_WORKFLOW_ID`
 * is R16/R19's unknown-reference code (400).
 */
export type ScheduleErrorCode =
  | 'INVALID_BODY'
  | 'SCHEDULE_NOT_FOUND'
  | 'UNPROCESSABLE_SCHEDULE_EXPIRED'
  | 'UNPROCESSABLE_SCHEDULE_INVALID'
  | 'INVALID_WORKFLOW_ID'

export class ScheduleError extends Error {
  readonly code: ScheduleErrorCode
  readonly details: { path?: string; problems?: readonly CronProblem[] } | undefined

  constructor(
    code: ScheduleErrorCode,
    message: string,
    details?: { path?: string; problems?: readonly CronProblem[] },
  ) {
    super(message)
    this.name = 'ScheduleError'
    this.code = code
    this.details = details
  }
}

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/

/** Per-kind trigger validation (S-11 校验表); every violation is one throw. */
export function validateTrigger(trigger: ScheduleTrigger, nowMs: number): void {
  switch (trigger.kind) {
    case 'interval':
      if (!Number.isInteger(trigger.intervalSeconds) || trigger.intervalSeconds < 60) {
        throw new ScheduleError(
          'INVALID_BODY',
          'trigger.intervalSeconds must be an integer of at least 60 seconds',
          { path: 'trigger.intervalSeconds' },
        )
      }
      return
    case 'cron': {
      const parsed = parseCron(trigger.cronExpr)
      if (!parsed.ok) {
        throw new ScheduleError('INVALID_BODY', 'trigger.cronExpr is not a valid five-field cron expression', {
          path: 'trigger.cronExpr',
          problems: parsed.problems,
        })
      }
      return
    }
    case 'daily':
      if (!TIME_PATTERN.test(trigger.time)) {
        throw new ScheduleError('INVALID_BODY', 'trigger.time must be a 24-hour HH:mm time', {
          path: 'trigger.time',
        })
      }
      return
    case 'weekly':
      if (!TIME_PATTERN.test(trigger.time)) {
        throw new ScheduleError('INVALID_BODY', 'trigger.time must be a 24-hour HH:mm time', {
          path: 'trigger.time',
        })
      }
      if (!Number.isInteger(trigger.weekday) || trigger.weekday < 0 || trigger.weekday > 6) {
        throw new ScheduleError('INVALID_BODY', 'trigger.weekday must be an integer 0-6 (0 = Sunday)', {
          path: 'trigger.weekday',
        })
      }
      return
    case 'once': {
      const at = Date.parse(trigger.at)
      if (Number.isNaN(at)) {
        throw new ScheduleError('INVALID_BODY', 'trigger.at must be an ISO-8601 UTC datetime', {
          path: 'trigger.at',
        })
      }
      if (at <= nowMs) {
        throw new ScheduleError('INVALID_BODY', 'trigger.at is already in the past', { path: 'trigger.at' })
      }
      return
    }
  }
}

/** Delivery failure → audit error code (R6 maps input validation to VALIDATION). */
export function deliveryErrorCode(thrown: unknown): string {
  if (thrown instanceof WorkflowError) {
    return thrown.code === 'UNPROCESSABLE_WORKFLOW_INVALID' ? 'VALIDATION' : thrown.code
  }
  return 'INTERNAL'
}

export function deliveryErrorMessage(thrown: unknown): string {
  return thrown instanceof Error && thrown.message !== '' ? thrown.message : 'delivery failed'
}
