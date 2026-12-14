import type { Delivery, JsonValue, SandboxLevel, WebhookTrigger } from '@infinia/v2-protocol'

import { isPlainObject } from '../workflow/model.js'

/**
 * Stored webhook-trigger and webhook-delivery shapes over `StorePort` (S-11
 * R17/R18〔2026-12-14 补〕, card W2). The full trigger record — including the
 * signing secret — lives under one `webhooks/item/<id>` key; the HTTP
 * projection carries the S-15 `WebhookTrigger` fields and only the
 * create/rotate answers carry the plaintext `secret` (S-11 R17). Delivery
 * records append under `webhooks/delivery/<20-digit zero-padded seq>` so key
 * order equals time order and the cursor is a plain storage key (S-11 R18);
 * they are a separate ledger from the schedule audit (`runs/audit/`) because
 * R18's row shape (`signatureOk`, no `scheduleId`) differs from R10's.
 */

/** Key prefix of persisted webhook-trigger records. */
export const WEBHOOKS_ITEM_PREFIX = 'webhooks/item/'
/** Key prefix of the webhook delivery ledger. */
export const WEBHOOK_DELIVERY_PREFIX = 'webhooks/delivery/'
/** Sequence counter for delivery keys, kept outside the ledger prefix. */
export const WEBHOOK_DELIVERY_SEQ_KEY = 'webhooks/delivery-seq'
/** Zero-padding width of delivery keys so lexicographic order equals time order. */
export const WEBHOOK_DELIVERY_KEY_WIDTH = 20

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
  return record
}

/** The HTTP Delivery projection (S-15 路由表「投递记录」): audit internals stay behind. */
export function projectDelivery(stored: StoredWebhookDelivery): Delivery {
  const delivery: Delivery = { id: stored.id, at: stored.at, status: stored.status }
  if (stored.reason !== undefined) delivery.reason = stored.reason
  if (stored.runId !== undefined) delivery.runId = stored.runId
  return delivery
}

/** The zero-padded ledger key for sequence `seq`. */
export function webhookDeliveryKey(seq: number): string {
  return `${WEBHOOK_DELIVERY_PREFIX}${String(seq).padStart(WEBHOOK_DELIVERY_KEY_WIDTH, '0')}`
}
