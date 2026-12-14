import type { Delivery, DeliveryList, StorePort } from '@infinia/v2-protocol'

import { SCHEDULES_ITEM_PREFIX, RUNS_AUDIT_PREFIX, decodeDeliveryAudit, decodeStoredSchedule } from './schedule-record.js'
import type { DeliveryAudit } from './schedule-record.js'
import { ScheduleError } from './trigger-validation.js'

/**
 * The R20 schedule delivery-ledger read (S-11 R20〔2026-12-14 补〕, card W2):
 * the same append-only ledger the delivery pipeline writes (S-11 R10,
 * `runs/audit/`), exposed newest first with keyset pagination — the cursor is
 * the storage key of the next record. `limit` clamps into 1–100 (default 20).
 * Read-only. Kept apart from `schedule-service.ts` for the 500-line rule.
 */

/** Delivery-list pagination (S-11 R20): `limit` 1–100, default 20, newest first. */
export interface ScheduleDeliveryQuery {
  cursor?: string | undefined
  limit?: number | undefined
}

/** `GET /schedules/:id/deliveries` — unknown schedules answer SCHEDULE_NOT_FOUND. */
export async function listScheduleDeliveries(
  store: StorePort,
  scheduleId: string,
  query: ScheduleDeliveryQuery = {},
): Promise<DeliveryList> {
  const stored = decodeStoredSchedule(await store.get(SCHEDULES_ITEM_PREFIX + scheduleId))
  if (stored === null) {
    throw new ScheduleError('SCHEDULE_NOT_FOUND', `no schedule named "${scheduleId}" is recorded`)
  }
  const limit =
    query.limit === undefined ? 20 : Math.min(100, Math.max(1, Math.floor(query.limit)))
  // Key order is time order (R10), so newest first walks the keys backwards.
  const keys = await store.list(RUNS_AUDIT_PREFIX)
  let index = keys.length - 1
  if (query.cursor !== undefined && query.cursor !== '') {
    const at = keys.indexOf(query.cursor)
    if (at !== -1) index = at
  }
  const items: Delivery[] = []
  while (index >= 0 && items.length < limit) {
    const key = keys[index]
    if (key === undefined) break
    const audit = decodeDeliveryAudit(await store.get(key))
    if (audit !== null && audit.scheduleId === scheduleId) items.push(projectDelivery(audit))
    index -= 1
  }
  // The cursor is the next older record's key; null once the ledger is exhausted.
  const nextKey = index >= 0 ? keys[index] : undefined
  return { items, nextCursor: nextKey ?? null }
}

/**
 * The R10 audit record folded onto the R20 wire shape: `started` → `accepted`
 * with its `runId`, `error` → `rejected` with the audit error code as
 * `reason`. The ledger's `kind`/`scheduleId`/`workflowId` internals stay
 * behind (the route implies the schedule; the wire shape is the R18 Delivery).
 */
function projectDelivery(audit: DeliveryAudit): Delivery {
  const delivery: Delivery = {
    id: audit.id,
    at: audit.ts,
    status: audit.outcome === 'started' ? 'accepted' : 'rejected',
  }
  if (audit.error !== undefined) delivery.reason = audit.error.code
  if (audit.runId !== null) delivery.runId = audit.runId
  return delivery
}
