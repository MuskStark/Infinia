import type { JsonValue, SandboxLevel, Schedule, ScheduleTrigger } from '@infinia/v2-protocol'

import { isPlainObject } from '../workflow/model.js'

/**
 * Stored schedule and delivery-audit shapes over `StorePort` (S-11, card
 * R2.9). The full schedule record — including the scheduler-internal
 * `nextFireAt`/`expired` state — lives under one `schedules/item/<id>` key;
 * the HTTP projection (`projectSchedule`) carries only the S-15 fields and
 * omits `nextFireAt` while disabled or expired. Audit records append under
 * `runs/audit/<20-digit zero-padded seq>` so key order equals time order and
 * the cursor is a plain storage key (S-11 审计记录).
 */

/** Key prefix of persisted schedule records. */
export const SCHEDULES_ITEM_PREFIX = 'schedules/item/'
/** Key prefix of the delivery audit ledger. */
export const RUNS_AUDIT_PREFIX = 'runs/audit/'
/** Sequence counter for audit keys, kept outside the ledger prefix. */
export const RUNS_AUDIT_SEQ_KEY = 'runs/audit-seq'
/** Zero-padding width of audit keys so lexicographic order equals time order. */
export const RUNS_AUDIT_KEY_WIDTH = 20

/** The persisted record: S-15 Schedule fields plus the scheduler internals. */
export interface StoredSchedule {
  id: string
  name: string
  trigger: ScheduleTrigger
  workflowId: string
  input?: JsonValue
  /** Permission level handed to delivered runs (S-11 概念). */
  sandbox?: SandboxLevel
  enabled: boolean
  createdAt: string
  /** ISO next-fire time; absent while disabled or expired. */
  nextFireAt?: string
  /** Set permanently once a `once` trigger fired (R8). */
  expired?: boolean
}

/** One delivery attempt's audit record (S-11 审计记录). */
export interface DeliveryAudit {
  /** `d_`-prefixed, server-generated. */
  id: string
  /** ISO-8601 UTC moment of the delivery. */
  ts: string
  /** `webhook` is tier-two; this version only writes `schedule`. */
  kind: 'schedule' | 'webhook'
  scheduleId: string
  workflowId: string
  /** The started run's id, or null when nothing started. */
  runId: string | null
  outcome: 'started' | 'error'
  /** Only on `outcome: "error"` (R6/R7/R16 codes). */
  error?: { code: string; message: string }
}

/** Lenient decode of a stored record; unreadable values read as absent. */
export function decodeStoredSchedule(raw: JsonValue | null): StoredSchedule | null {
  if (!isPlainObject(raw)) return null
  const { id, name, trigger, workflowId, enabled, createdAt } = raw
  if (
    typeof id !== 'string' ||
    typeof name !== 'string' ||
    typeof workflowId !== 'string' ||
    typeof enabled !== 'boolean' ||
    typeof createdAt !== 'string' ||
    !isPlainObject(trigger) ||
    typeof trigger.kind !== 'string'
  ) {
    return null
  }
  const stored: StoredSchedule = {
    id,
    name,
    trigger: trigger as ScheduleTrigger,
    workflowId,
    enabled,
    createdAt,
  }
  if (raw.input !== undefined) stored.input = raw.input as JsonValue
  if (raw.sandbox === 'read-only' || raw.sandbox === 'full-access' || raw.sandbox === 'workspace-write') {
    stored.sandbox = raw.sandbox as SandboxLevel
  }
  if (typeof raw.nextFireAt === 'string') stored.nextFireAt = raw.nextFireAt
  if (raw.expired === true) stored.expired = true
  return stored
}

/** The S-15 Schedule projection: internal state never leaks (S-11 接口节). */
export function projectSchedule(stored: StoredSchedule): Schedule {
  const resource: Schedule = {
    id: stored.id,
    name: stored.name,
    trigger: stored.trigger,
    workflowId: stored.workflowId,
    enabled: stored.enabled,
  }
  if (stored.input !== undefined) resource.input = stored.input
  if (stored.sandbox !== undefined) resource.sandbox = stored.sandbox
  if (stored.enabled && !stored.expired && stored.nextFireAt !== undefined) {
    resource.nextFireAt = stored.nextFireAt
  }
  return resource
}

/** Lenient decode of an audit record; unreadable values read as absent. */
export function decodeDeliveryAudit(raw: JsonValue | null): DeliveryAudit | null {
  if (!isPlainObject(raw)) return null
  const { id, ts, kind, scheduleId, workflowId, runId, outcome } = raw
  if (
    typeof id !== 'string' ||
    typeof ts !== 'string' ||
    (kind !== 'schedule' && kind !== 'webhook') ||
    typeof scheduleId !== 'string' ||
    typeof workflowId !== 'string' ||
    (runId !== null && typeof runId !== 'string') ||
    (outcome !== 'started' && outcome !== 'error')
  ) {
    return null
  }
  const audit: DeliveryAudit = { id, ts, kind, scheduleId, workflowId, runId, outcome }
  if (isPlainObject(raw.error) && typeof raw.error.code === 'string' && typeof raw.error.message === 'string') {
    audit.error = { code: raw.error.code, message: raw.error.message }
  }
  return audit
}

/** The zero-padded ledger key for sequence `seq`. */
export function deliveryAuditKey(seq: number): string {
  return `${RUNS_AUDIT_PREFIX}${String(seq).padStart(RUNS_AUDIT_KEY_WIDTH, '0')}`
}
