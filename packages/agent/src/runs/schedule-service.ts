import type {
  Clock,
  CreateScheduleBody,
  DeliveryList,
  Event,
  JsonValue,
  Logger,
  NotificationPolicy,
  Run,
  RunTrigger,
  SandboxLevel,
  Schedule,
  ScheduleList,
  ScheduleTrigger,
  StorePort,
  UpdateScheduleBody,
} from '@infinia/v2-protocol'

import { UnattendedRunMonitor, type NotificationProducer } from './run-monitor.js'
import { nextFireAt } from './next-fire.js'
import { listScheduleDeliveries } from './schedule-deliveries.js'
import type { ScheduleDeliveryQuery } from './schedule-deliveries.js'
import { applyScheduleUpdate } from './schedule-update.js'
import {
  RUNS_AUDIT_PREFIX,
  RUNS_AUDIT_SEQ_KEY,
  SCHEDULES_ITEM_PREFIX,
  decodeDeliveryAudit,
  decodeStoredSchedule,
  deliveryAuditKey,
  projectSchedule,
  type DeliveryAudit,
  type StoredSchedule,
} from './schedule-record.js'
import {
  ScheduleError,
  deliveryErrorCode,
  deliveryErrorMessage,
  validateTrigger,
} from './trigger-validation.js'

export { ScheduleError } from './trigger-validation.js'
export type { ScheduleErrorCode } from './trigger-validation.js'

/**
 * ScheduleService (S-11, card R2.9): the service seam behind the server's
 * `ScheduleRoutesDeps` — schedule CRUD over `StorePort`, the per-kind trigger
 * validation table (校验表), the derived `nextFireAt` for all five rules,
 * enable/disable, the immediate `fire` delivery, the delivery-audit ledger and
 * the unattended notification hookup. The scheduler-facing trio
 * (`dueSchedules`/`deliver`/`advanceAfterFire`) is what `Scheduler` ticks.
 * Coded domain errors keep their string `code` (`INVALID_BODY` 400,
 * `SCHEDULE_NOT_FOUND` 404, `UNPROCESSABLE_SCHEDULE_EXPIRED` 422, and the
 * rethrown `WorkflowError` codes from the delivery entry — e.g.
 * `BUDGET_EXHAUSTED` 429); HTTP mapping stays in the server layer.
 */

/** The workflow surface the schedule domain needs (structurally backed by WorkflowService). */
export interface ScheduleWorkflowPort {
  exists(workflowId: string): Promise<boolean>
  getRun(runId: string): Promise<Run | null>
  startRunForTrigger(request: {
    workflowId: string
    input?: JsonValue
    sandbox?: SandboxLevelInput
    trigger: RunTrigger
  }): Promise<Run>
}

type SandboxLevelInput = SandboxLevel

/** R5 pagination parameters, structurally the server route's `PageQuery`. */
export interface ScheduleListQuery {
  cursor?: string | undefined
  limit: number
}

export interface DeliveryListQuery {
  /** Only deliveries of this schedule. */
  scheduleId?: string | undefined
  /** Opaque cursor (a storage key) from a previous page's `nextCursor`. */
  cursor?: string | undefined
  /** Page size; default 50, clamped to 1–200. */
  limit?: number | undefined
}

export interface ScheduleServiceDeps {
  store: StorePort
  clock: Clock
  workflows: ScheduleWorkflowPort
  /** Unattended notifications; absent → `onRunEvent` is a no-op. */
  notifications?: NotificationProducer
  /** specs/settings R40: the centre gate holder (absent = everything records). */
  notificationsRef?: { current: NotificationPolicy }
  logger?: Logger
  /** Publishes the `notification.created` frames the host fans out (global). */
  onFrame?: (event: Event) => void
  /** Id generators (test seam); defaults are `sc_`/`d_` time+counter ids. */
  generateScheduleId?: () => string
  generateDeliveryId?: () => string
}

/** Create answers the persisted schedule or the unknown-workflow failure (R16). */
export type ScheduleCreateResult = { ok: true; resource: Schedule } | { ok: false; code: 'INVALID_WORKFLOW_ID' }

export interface DeliveryOutcome {
  audit: DeliveryAudit
  /** The started run, or null when nothing started. */
  run: Run | null
  /** The original thrown error of a failed delivery (rethrown by fire). */
  thrown?: unknown
}

let idCounter = 0

function defaultId(prefix: string): string {
  idCounter += 1
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

const DEFAULT_DELIVERY_LIMIT = 50
const MAX_DELIVERY_LIMIT = 200

export class ScheduleService {
  private readonly deps: ScheduleServiceDeps
  /** Present only when a notification producer was injected. */
  private readonly monitor: UnattendedRunMonitor | null

  constructor(deps: ScheduleServiceDeps) {
    this.deps = deps
    this.monitor =
      deps.notifications !== undefined
        ? new UnattendedRunMonitor({
            notifications: deps.notifications,
            getRun: (runId) => deps.workflows.getRun(runId),
            ...(deps.logger !== undefined ? { logger: deps.logger } : {}),
            ...(deps.onFrame !== undefined ? { onFrame: deps.onFrame } : {}),
            ...(deps.notificationsRef !== undefined ? { notificationsRef: deps.notificationsRef } : {}),
          })
        : null
  }

  // --- ScheduleRoutesDeps ---------------------------------------------------

  /** `GET /schedules` — newest first (createdAt descending), R5 pagination. */
  async listSchedules(query: ScheduleListQuery): Promise<ScheduleList> {
    const keys = await this.deps.store.list(SCHEDULES_ITEM_PREFIX)
    const stored: StoredSchedule[] = []
    for (const key of keys) {
      const record = decodeStoredSchedule(await this.deps.store.get(key))
      if (record !== null) stored.push(record)
    }
    stored.sort((a, b) =>
      a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1,
    )
    let start = 0
    if (query.cursor !== undefined) {
      const index = stored.findIndex((item) => item.id === query.cursor)
      if (index >= 0) start = index + 1
    }
    const slice = stored.slice(start, start + query.limit)
    const last = slice[slice.length - 1]
    const nextCursor = start + slice.length < stored.length && last !== undefined ? last.id : null
    return { items: slice.map(projectSchedule), nextCursor }
  }

  /**
   * `POST /schedules` — validates the trigger per kind (R1: cron carries the
   * full `problems` list, E11/E12/E13/E14), checks the referenced workflow
   * (R16 → `INVALID_WORKFLOW_ID`) and persists the derived `nextFireAt`
   * (R3). Created-disabled schedules compute theirs on first enable (R9).
   */
  async createSchedule(body: CreateScheduleBody): Promise<ScheduleCreateResult> {
    const nowMs = this.deps.clock.now()
    validateTrigger(body.trigger, nowMs)
    if (!(await this.deps.workflows.exists(body.workflowId))) {
      return { ok: false, code: 'INVALID_WORKFLOW_ID' }
    }
    const enabled = body.enabled !== false
    const stored: StoredSchedule = {
      id: this.deps.generateScheduleId?.() ?? defaultId('sc'),
      name: body.name,
      trigger: body.trigger,
      workflowId: body.workflowId,
      enabled,
      createdAt: new Date(nowMs).toISOString(),
    }
    if (body.input !== undefined) stored.input = body.input
    if (body.sandbox !== undefined) stored.sandbox = body.sandbox
    if (enabled) {
      const next = nextFireAt(body.trigger, nowMs)
      if (next !== null) stored.nextFireAt = new Date(next).toISOString()
    }
    await this.deps.store.set(SCHEDULES_ITEM_PREFIX + stored.id, stored as unknown as JsonValue)
    return { ok: true, resource: projectSchedule(stored) }
  }

  /**
   * `PATCH /schedules/:id` — the R19 partial update (S-11 R19〔2026-12-14
   * 修订〕; implemented in `schedule-update.ts`): any of
   * name/trigger/workflowId/input/sandbox/enabled, absent fields keep their
   * stored values, any change recomputes `nextFireAt`. A patched `once` in
   * the past answers `UNPROCESSABLE_SCHEDULE_INVALID`; an unknown
   * `workflowId` answers `INVALID_WORKFLOW_ID`; an expired `once` cannot be
   * re-enabled (`UNPROCESSABLE_SCHEDULE_EXPIRED`, R8/E4). Enable/disable-only
   * patches keep their S-11 R3/R9 semantics (drop on disable, recompute from
   * now on enable).
   */
  async updateSchedule(scheduleId: string, body: UpdateScheduleBody): Promise<Schedule> {
    return applyScheduleUpdate(
      {
        store: this.deps.store,
        clock: this.deps.clock,
        workflowExists: (workflowId) => this.deps.workflows.exists(workflowId),
      },
      scheduleId,
      body,
    )
  }

  /**
   * `POST /schedules/:id/fire` — immediate delivery (E16): one run with
   * `trigger:"schedule"`, the audit record is written, `nextFireAt` is not
   * touched. Failed deliveries write the error audit and rethrow the coded
   * original (budget → `BUDGET_EXHAUSTED` 429, R7).
   */
  async fireSchedule(scheduleId: string): Promise<Run> {
    const stored = await this.requireStored(scheduleId)
    if (stored.expired) {
      throw new ScheduleError(
        'UNPROCESSABLE_SCHEDULE_EXPIRED',
        `schedule "${scheduleId}" fired its one-shot trigger and is expired`,
      )
    }
    const outcome = await this.deliver(stored)
    if (outcome.run !== null) return outcome.run
    if (outcome.thrown instanceof Error) throw outcome.thrown
    throw new ScheduleError('INVALID_BODY', 'schedule delivery failed')
  }

  /** `DELETE /schedules/:id` — runs in flight are not cancelled (R9). */
  async deleteSchedule(scheduleId: string): Promise<void> {
    const stored = await this.requireStored(scheduleId)
    await this.deps.store.delete(SCHEDULES_ITEM_PREFIX + stored.id)
  }

  /**
   * `GET /schedules/:id/deliveries` (S-11 R20, card W2) — the R10 delivery
   * ledger of one schedule, newest first, `limit` 1–100 default 20; read-only.
   * Implemented in `schedule-deliveries.ts` over the same ledger
   * {@link listDeliveries} reads.
   */
  async listScheduleDeliveries(
    scheduleId: string,
    query: ScheduleDeliveryQuery = {},
  ): Promise<DeliveryList> {
    return listScheduleDeliveries(this.deps.store, scheduleId, query)
  }

  // --- Scheduler seam ---------------------------------------------------------

  /** All enabled schedules whose persisted `nextFireAt` is due at `now`. */
  async dueSchedules(now: number): Promise<StoredSchedule[]> {
    const keys = await this.deps.store.list(SCHEDULES_ITEM_PREFIX)
    const due: StoredSchedule[] = []
    for (const key of keys) {
      const stored = decodeStoredSchedule(await this.deps.store.get(key))
      if (stored === null || !stored.enabled || stored.nextFireAt === undefined) continue
      if (Date.parse(stored.nextFireAt) <= now) due.push(stored)
    }
    return due
  }

  /**
   * Advances the beat after a delivery at `firedAtMs` (R4/E6): from the
   * actual fire moment, so a multi-beat outage catches up exactly once. A
   * fired `once` expires permanently (R8); a rule that can never match again
   * simply stays without `nextFireAt`.
   */
  async advanceAfterFire(scheduleId: string, firedAtMs: number): Promise<StoredSchedule | null> {
    const stored = await this.requireStoredOrNull(scheduleId)
    if (stored === null) return null
    if (stored.trigger.kind === 'once') {
      stored.expired = true
      stored.enabled = false
      delete stored.nextFireAt
    } else {
      const next = nextFireAt(stored.trigger, firedAtMs)
      if (next === null) delete stored.nextFireAt
      else stored.nextFireAt = new Date(next).toISOString()
    }
    await this.save(stored)
    return stored
  }

  /**
   * One delivery attempt (S-11 服务层 `deliver`): starts the run through the
   * workflow port with `trigger:"schedule"`; on failure no run exists and an
   * error audit record is written (R6/R7/R16). The budget-exhausted failure
   * additionally produces one failure notification (R7/E15).
   */
  async deliver(schedule: StoredSchedule): Promise<DeliveryOutcome> {
    const firedAtMs = this.deps.clock.now()
    let run: Run
    try {
      run = await this.deps.workflows.startRunForTrigger({
        workflowId: schedule.workflowId,
        ...(schedule.input !== undefined ? { input: schedule.input } : {}),
        ...(schedule.sandbox !== undefined ? { sandbox: schedule.sandbox } : {}),
        trigger: 'schedule',
      })
    } catch (thrown: unknown) {
      const error = { code: deliveryErrorCode(thrown), message: deliveryErrorMessage(thrown) }
      const audit = await this.appendAudit(schedule, null, 'error', error, firedAtMs)
      if (error.code === 'BUDGET_EXHAUSTED' && this.monitor !== null) {
        await this.monitor.notifyDeliveryFailure(schedule.id, error.message)
      }
      this.deps.logger?.warn('schedule delivery failed', {
        scheduleId: schedule.id,
        code: error.code,
        reason: error.message,
      })
      return { audit, run: null, thrown }
    }
    const audit = await this.appendAudit(schedule, run.id, 'started', undefined, firedAtMs)
    return { audit, run }
  }

  /**
   * The delivery audit ledger (S-11 审计记录): oldest first (key order =
   * time order), optional schedule filter, keyset pagination where the
   * cursor is the storage key of the next record.
   */
  async listDeliveries(
    query: DeliveryListQuery = {},
  ): Promise<{ items: DeliveryAudit[]; nextCursor: string | null }> {
    const limit =
      query.limit === undefined
        ? DEFAULT_DELIVERY_LIMIT
        : Math.min(MAX_DELIVERY_LIMIT, Math.max(1, Math.floor(query.limit)))
    const keys = await this.deps.store.list(RUNS_AUDIT_PREFIX)
    let start = 0
    if (query.cursor !== undefined && query.cursor !== '') {
      const index = keys.indexOf(query.cursor)
      if (index !== -1) start = index
    }
    const items: DeliveryAudit[] = []
    let nextCursor: string | null = null
    for (let i = start; i < keys.length; i += 1) {
      const key = keys[i]
      if (key === undefined) continue
      const audit = decodeDeliveryAudit(await this.deps.store.get(key))
      if (audit === null) continue
      if (query.scheduleId !== undefined && audit.scheduleId !== query.scheduleId) continue
      if (items.length >= limit) {
        nextCursor = key
        break
      }
      items.push(audit)
    }
    return { items, nextCursor }
  }

  // --- unattended notification hookup -----------------------------------------

  /**
   * The frame seam the composition root wires (S-11 无人值守的通知): forward
   * every run frame together with the run's trigger; schedule-triggered
   * approval pauses and failures become notifications (E7/E8/R12). No-op
   * without a notification producer.
   */
  async onRunEvent(frame: Event, trigger: RunTrigger): Promise<void> {
    if (this.monitor === null) return
    await this.monitor.onRunEvent(frame, trigger)
  }

  // --- internals ---------------------------------------------------------------

  private async requireStored(scheduleId: string): Promise<StoredSchedule> {
    const stored = await this.requireStoredOrNull(scheduleId)
    if (stored === null) {
      throw new ScheduleError('SCHEDULE_NOT_FOUND', `no schedule named "${scheduleId}" is recorded`)
    }
    return stored
  }

  private async requireStoredOrNull(scheduleId: string): Promise<StoredSchedule | null> {
    return decodeStoredSchedule(await this.deps.store.get(SCHEDULES_ITEM_PREFIX + scheduleId))
  }

  private async save(stored: StoredSchedule): Promise<void> {
    await this.deps.store.set(SCHEDULES_ITEM_PREFIX + stored.id, stored as unknown as JsonValue)
  }

  /** Appends one audit record under its zero-padded, time-ordered key (R10). */
  private async appendAudit(
    schedule: StoredSchedule,
    runId: string | null,
    outcome: 'started' | 'error',
    error: { code: string; message: string } | undefined,
    firedAtMs: number,
  ): Promise<DeliveryAudit> {
    const seq = await this.nextAuditSeq()
    const audit: DeliveryAudit = {
      id: this.deps.generateDeliveryId?.() ?? defaultId('d'),
      ts: new Date(firedAtMs).toISOString(),
      kind: 'schedule',
      scheduleId: schedule.id,
      workflowId: schedule.workflowId,
      runId,
      outcome,
    }
    if (error !== undefined) audit.error = error
    await this.deps.store.set(deliveryAuditKey(seq), audit as unknown as JsonValue)
    return audit
  }

  /**
   * The audit seq from the store's atomic counter (specs/runs
   * 〔2026-12-29 补 · 安全审查〕: no read-modify-write across awaits). The
   * counter's state is the kv number at `RUNS_AUDIT_SEQ_KEY` — the legacy key
   * this method used to maintain — so an upgraded store adopts it verbatim;
   * the lazy seed keeps the old derive-from-ledger-size fallback for a store
   * that somehow lost the key.
   */
  private async nextAuditSeq(): Promise<number> {
    return this.deps.store.nextCounter(RUNS_AUDIT_SEQ_KEY, async () => {
      const existing = await this.deps.store.list(RUNS_AUDIT_PREFIX)
      return existing.length
    })
  }
}
