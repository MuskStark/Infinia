import type { Delivery, JsonValue, SandboxLevel, WebhookTrigger } from '@infinia/v2-protocol'

import { isPlainObject } from '../workflow/model.js'

/**
 * Stored webhook-trigger and webhook-delivery shapes over `StorePort` (S-11
 * R17/R18〔2026-12-14 补〕, card W2). The full trigger record — including the
 * signing secret — lives under one `webhooks/item/<id>` key; the HTTP
 * projection carries the S-15 `WebhookTrigger` fields and only the
 * create/rotate answers carry the plaintext `secret` (S-11 R17). Delivery
 * records append under one key space per trigger,
 * `webhooks/delivery/<id>/<20-digit zero-padded seq>`〔2026-12-29 补 · 安全审查：
 * a page read walks only that trigger's keys, and the seq comes from the
 * trigger's atomic counter, never a global read-modify-write〕, so key order
 * equals time order and the cursor is a plain storage key (S-11 R18); they
 * are a separate ledger from the schedule audit (`runs/audit/`) because
 * R18's row shape (`signatureOk`, no `scheduleId`) differs from R10's. Rows
 * persisted before the per-trigger key space live under the bare
 * `webhooks/delivery/<seq>` legacy keys and are moved once, on first touch
 * (S-11 R18〔2026-12-29 补〕).
 */

/** Key prefix of persisted webhook-trigger records. */
export const WEBHOOKS_ITEM_PREFIX = 'webhooks/item/'
/**
 * Key prefix of the webhook delivery ledger: the legacy global row keys and
 * — one level deeper — the per-trigger key space of R18〔2026-12-29 补〕.
 */
export const WEBHOOK_DELIVERY_PREFIX = 'webhooks/delivery/'
/**
 * Key prefix of the atomic event-id claims (R17〔2026-12-30 补 · 安全审查〕):
 * one level deeper — `webhooks/event/<webhookId>/<percent-encoded eventId>` —
 * sits one trigger's dedupe key space, each key insertable exactly once.
 */
export const WEBHOOK_EVENT_CLAIM_PREFIX = 'webhooks/event/'
/** Zero-padding width of delivery keys so lexicographic order equals time order. */
export const WEBHOOK_DELIVERY_KEY_WIDTH = 20

/** Rejected-row cap per trigger (R18〔2026-12-29 补 · 安全审查〕: 200). */
export const WEBHOOK_REJECTED_ROW_CAP = 200
/** Retention cap per trigger: the newest 2000 ledger rows are kept (R18〔2026-12-29 补〕). */
export const WEBHOOK_LEDGER_RETENTION = 2000
/** Legacy-row decode cap of the one-time migration (R18〔2026-12-29 补〕). */
export const WEBHOOK_MIGRATION_SCAN_CAP = 4000
/** Per-trigger delivery budget (R17〔2026-12-29 补 · 安全审查〕: 30 per 60 s). */
export const WEBHOOK_RATE_WINDOW_LIMIT = 30
/** Per-trigger delivery budget's fixed window in ms (R17〔2026-12-29 补〕). */
export const WEBHOOK_RATE_WINDOW_MS = 60 * 1000
/** How far a `x-infinia-timestamp` may drift from the server clock (R17〔2026-12-29 补〕). */
export const WEBHOOK_TIMESTAMP_SKEW_MS = 5 * 60 * 1000
/**
 * An unresolved event-id claim older than this is presumed abandoned by a
 * crashed handler and may be stolen (R17〔2026-12-30 补 · 安全审查〕: the
 * skew window — a live handler resolves its claim within milliseconds).
 */
export const WEBHOOK_EVENT_CLAIM_STALE_MS = 5 * 60 * 1000
/** Wait between resolution polls of an in-flight claim (R17〔2026-12-30 补〕). */
export const WEBHOOK_EVENT_CLAIM_POLL_MS = 25
/** Poll bound of the wait: 200 × 25 ms = 5 s before answering RATE_LIMITED. */
export const WEBHOOK_EVENT_CLAIM_POLL_ATTEMPTS = 200

/** The persisted record: S-15 WebhookTrigger fields plus the signing secret. */
export interface StoredWebhook {
  id: string
  name: string
  workflowId: string
  input?: JsonValue
  /** Permission level handed to delivered runs (S-11 概念). */
  sandbox?: SandboxLevel
  enabled: boolean
  /** Lowercase-hex HMAC key (32 random bytes → 64 chars), never projected. */
  secret: string
  createdAt: string
}

/**
 * One inbound `POST /hooks/:id` request's delivery record (S-11 R18). Kept in
 * storage only — the HTTP projection ({@link projectDelivery}) drops
 * `webhookId` (implied by the route) and `signatureOk` (not an S-15 field).
 */
export interface StoredWebhookDelivery {
  /** `d_`-prefixed, server-generated. */
  id: string
  /** ISO-8601 UTC moment of the inbound request. */
  at: string
  webhookId: string
  status: 'accepted' | 'rejected'
  /** The error code of a rejected delivery (R18: `reason?(错误码)`). */
  reason?: string
  /** Only on `accepted`. */
  runId?: string
  /**
   * The sender's `x-infinia-event-id` of an accepted delivery
   * (R17〔2026-12-29 补 · 安全审查〕): the replay-dedup key. Internal — the
   * HTTP projection omits it.
   */
  eventId?: string
  signatureOk: boolean
}

/** Lowercase-hex encoding of the secret bytes (R17: 签名是小写十六进制 HMAC). */
export function hexOf(bytes: Uint8Array): string {
  let hex = ''
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0')
  return hex
}

/** The 32 secret bytes back from their stored hex form (HMAC key material). */
export function hexBytesOf(hex: string): Uint8Array {
  const bytes = new Uint8Array(Math.floor(hex.length / 2))
  for (let i = 0; i + 1 < hex.length; i += 2) {
    bytes[i / 2] = Number.parseInt(hex.slice(i, i + 2), 16)
  }
  return bytes
}

/** Lenient decode of a stored trigger; unreadable values read as absent. */
export function decodeStoredWebhook(raw: JsonValue | null): StoredWebhook | null {
  if (!isPlainObject(raw)) return null
  const { id, name, workflowId, enabled, secret, createdAt } = raw
  if (
    typeof id !== 'string' ||
    typeof name !== 'string' ||
    typeof workflowId !== 'string' ||
    typeof enabled !== 'boolean' ||
    typeof secret !== 'string' ||
    typeof createdAt !== 'string'
  ) {
    return null
  }
  const stored: StoredWebhook = { id, name, workflowId, enabled, secret, createdAt }
  if (raw.input !== undefined) stored.input = raw.input as JsonValue
  if (raw.sandbox === 'read-only' || raw.sandbox === 'full-access' || raw.sandbox === 'workspace-write') {
    stored.sandbox = raw.sandbox as SandboxLevel
  }
  return stored
}

/**
 * The S-15 WebhookTrigger projection: the secret never leaks here (only the
 * create/rotate answers attach it, which the service does explicitly), and
 * `publicUrl` is `<publicBase>/api/v1/hooks/<id>` with the base supplied by
 * the caller (settings `client.webhookBaseUrl` or the request's Origin —
 * both live above the agent core, S-11 R17 / specs/http 路由表补记).
 */
export function projectWebhook(stored: StoredWebhook, publicBase?: string): WebhookTrigger {
  const base = (publicBase ?? '').replace(/\/+$/, '')
  const resource: WebhookTrigger = {
    id: stored.id,
    name: stored.name,
    workflowId: stored.workflowId,
    enabled: stored.enabled,
    publicUrl: `${base}/api/v1/hooks/${stored.id}`,
    createdAt: stored.createdAt,
  }
  if (stored.input !== undefined) resource.input = stored.input
  if (stored.sandbox !== undefined) resource.sandbox = stored.sandbox
  return resource
}

/** Lenient decode of a delivery record; unreadable values read as absent. */
export function decodeStoredWebhookDelivery(raw: JsonValue | null): StoredWebhookDelivery | null {
  if (!isPlainObject(raw)) return null
  const { id, at, webhookId, status, signatureOk } = raw
  if (
    typeof id !== 'string' ||
    typeof at !== 'string' ||
    typeof webhookId !== 'string' ||
    (status !== 'accepted' && status !== 'rejected') ||
    typeof signatureOk !== 'boolean'
  ) {
    return null
  }
  const record: StoredWebhookDelivery = { id, at, webhookId, status, signatureOk }
  if (typeof raw.reason === 'string') record.reason = raw.reason
  if (typeof raw.runId === 'string') record.runId = raw.runId
  if (typeof raw.eventId === 'string') record.eventId = raw.eventId
  return record
}

/** The HTTP Delivery projection (S-15 路由表「投递记录」): audit internals stay behind. */
export function projectDelivery(stored: StoredWebhookDelivery): Delivery {
  const delivery: Delivery = { id: stored.id, at: stored.at, status: stored.status }
  if (stored.reason !== undefined) delivery.reason = stored.reason
  if (stored.runId !== undefined) delivery.runId = stored.runId
  return delivery
}

/** The zero-padded ledger key of one trigger's sequence `seq` (R18〔2026-12-29 补〕). */
export function webhookDeliveryKey(webhookId: string, seq: number): string {
  return `${WEBHOOK_DELIVERY_PREFIX}${webhookId}/${String(seq).padStart(WEBHOOK_DELIVERY_KEY_WIDTH, '0')}`
}

/** The per-trigger ledger prefix a page read walks (R18〔2026-12-29 补〕). */
export function webhookDeliveryPrefix(webhookId: string): string {
  return `${WEBHOOK_DELIVERY_PREFIX}${webhookId}/`
}

/** The trigger's atomic delivery-seq counter key, outside the ledger prefix. */
export function webhookDeliveryCounterKey(webhookId: string): string {
  return `webhooks/delivery-seq/${webhookId}`
}

/** The trigger's rejected-row tally counter key (R18〔2026-12-29 补 · 安全审查〕). */
export function webhookRejectedCounterKey(webhookId: string): string {
  return `webhooks/rejected/${webhookId}`
}

/** The fixed-window delivery budget counter of one trigger and window (R17〔2026-12-29 补〕). */
export function webhookRateCounterKey(webhookId: string, windowIndex: number): string {
  return `webhooks/rate/${webhookId}/${windowIndex}`
}

/** The one-time legacy-ledger migration marker of a trigger (R18〔2026-12-29 补〕). */
export function webhookLedgerMigratedKey(webhookId: string): string {
  return `webhooks/delivery-migrated/${webhookId}`
}

/**
 * The stored atomic event-id claim (R17〔2026-12-30 补 · 安全审查〕): the
 * dedupe token one delivery wins with a single `setIfAbsent` on the
 * `(webhookId, eventId)` key. Internal audit state — it never appears on the
 * wire and is not a delivery row (R18's ledger keeps its own key space).
 */
export interface StoredWebhookEventClaim {
  webhookId: string
  /** The sender's `x-infinia-event-id`, verbatim. */
  eventId: string
  /** ISO-8601 UTC moment the claim was taken (the prune's age order). */
  at: string
  /** Set once the winner's run has started; claim readers replay this run. */
  runId?: string
}

/** Lenient decode of a claim; unreadable values read as absent. */
export function decodeStoredWebhookEventClaim(raw: JsonValue | null): StoredWebhookEventClaim | null {
  if (!isPlainObject(raw)) return null
  const { webhookId, eventId, at } = raw
  if (typeof webhookId !== 'string' || typeof eventId !== 'string' || typeof at !== 'string') return null
  const claim: StoredWebhookEventClaim = { webhookId, eventId, at }
  if (typeof raw.runId === 'string') claim.runId = raw.runId
  return claim
}

/**
 * The dedupe key of one trigger's event id (R17〔2026-12-30 补〕). The event
 * id is sender-controlled, so it goes through `encodeURIComponent` — an
 * injective encoding that never emits `/`, so distinct event ids map to
 * distinct keys inside the trigger's key space, whatever bytes the sender
 * chose.
 */
export function webhookEventClaimKey(webhookId: string, eventId: string): string {
  return `${WEBHOOK_EVENT_CLAIM_PREFIX}${webhookId}/${encodeURIComponent(eventId)}`
}

/** The per-trigger claim key space the retention prune walks (R17〔2026-12-30 补〕). */
export function webhookEventClaimPrefix(webhookId: string): string {
  return `${WEBHOOK_EVENT_CLAIM_PREFIX}${webhookId}/`
}
