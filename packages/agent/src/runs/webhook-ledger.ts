import type { DeliveryList, JsonValue, StorePort } from '@infinia/v2-protocol'

import {
  WEBHOOK_LEDGER_RETENTION,
  WEBHOOK_MIGRATION_SCAN_CAP,
  WEBHOOK_REJECTED_ROW_CAP,
  WEBHOOK_DELIVERY_PREFIX,
  decodeStoredWebhookDelivery,
  projectDelivery,
  webhookDeliveryCounterKey,
  webhookDeliveryKey,
  webhookDeliveryPrefix,
  webhookLedgerMigratedKey,
  webhookRejectedCounterKey,
  type StoredWebhook,
  type StoredWebhookDelivery,
} from './webhook-record.js'

/**
 * The webhook delivery ledger over `StorePort` (S-11 R18〔2026-12-14 补〕;
 * bounded per specs/runs R18〔2026-12-29 补 · 安全审查〕). Rows live in the
 * trigger's own key space (`webhooks/delivery/<id>/<seq>`, seq from the
 * trigger's atomic counter — never a global read-modify-write), reads walk
 * only that key space, rejected rows stop being written past a per-trigger
 * cap (the counter keeps the tally), and every append prunes the trigger's
 * rows beyond the retention cap. Rows persisted before the per-trigger key
 * space existed are moved once, on the trigger's first touch.
 */

/** The append fields of one delivery row (R18's stored shape). */
export interface DeliveryAppendFields {
  status: 'accepted' | 'rejected'
  signatureOk: boolean
  reason?: string
  runId?: string
  /** The sender's `x-infinia-event-id` of an accepted delivery (R17〔2026-12-29 补〕). */
  eventId?: string
}

/** Delivery-list pagination (S-11 R18): `limit` 1–100, default 20, newest first. */
export interface DeliveryPageQuery {
  cursor?: string | undefined
  limit?: number | undefined
}

let idCounter = 0

function defaultId(prefix: string): string {
  idCounter += 1
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

export class WebhookDeliveryLedger {
  private readonly store: StorePort
  private readonly generateDeliveryId: () => string
  /** Per-trigger migration promises: the one-time move never interleaves. */
  private readonly migrations = new Map<string, Promise<void>>()

  constructor(options: { store: StorePort; generateDeliveryId?: () => string }) {
    this.store = options.store
    this.generateDeliveryId = options.generateDeliveryId ?? (() => defaultId('d'))
  }

  /**
   * Appends one delivery row under the trigger's next zero-padded,
   * time-ordered key (R18). Rejected rows past the per-trigger cap only bump
   * the tally counter — a flood of wrong-signature requests cannot grow the
   * ledger (R18〔2026-12-29 补 · 安全审查〕).
   */
  async append(stored: StoredWebhook, at: string, fields: DeliveryAppendFields): Promise<void> {
    await this.ensureMigrated(stored.id)
    if (fields.status === 'rejected') {
      const rejected = await this.store.nextCounter(webhookRejectedCounterKey(stored.id))
      if (rejected > WEBHOOK_REJECTED_ROW_CAP) return
    }
    const record: StoredWebhookDelivery = {
      id: this.generateDeliveryId(),
      at,
      webhookId: stored.id,
      status: fields.status,
      signatureOk: fields.signatureOk,
    }
    if (fields.reason !== undefined) record.reason = fields.reason
    if (fields.runId !== undefined) record.runId = fields.runId
    if (fields.eventId !== undefined) record.eventId = fields.eventId
    const seq = await this.store.nextCounter(webhookDeliveryCounterKey(stored.id))
    await this.store.set(webhookDeliveryKey(stored.id, seq), record as unknown as JsonValue)
    await this.prune(stored.id)
  }

  /**
   * The trigger's ledger page, newest first, keyset pagination where the
   * cursor is the storage key of the next record (S-11 R18). The walk is
   * confined to the trigger's own keys — a page read no longer decodes the
   * whole ledger (R18〔2026-12-29 补 · 安全审查〕).
   */
  async list(webhookId: string, query: DeliveryPageQuery = {}): Promise<DeliveryList> {
    await this.ensureMigrated(webhookId)
    const limit = query.limit === undefined ? 20 : Math.min(100, Math.max(1, Math.floor(query.limit)))
    const keys = await this.store.list(webhookDeliveryPrefix(webhookId))
    let index = keys.length - 1
    if (query.cursor !== undefined && query.cursor !== '') {
      const at = keys.indexOf(query.cursor)
      if (at !== -1) index = at
    }
    const items: DeliveryList['items'] = []
    while (index >= 0 && items.length < limit) {
      const key = keys[index]
      if (key === undefined) break
      const record = decodeStoredWebhookDelivery(await this.store.get(key))
      if (record !== null && record.webhookId === webhookId) items.push(projectDelivery(record))
      index -= 1
    }
    // The cursor is the next older record's key; null once the ledger is exhausted.
    const nextKey = index >= 0 ? keys[index] : undefined
    return { items, nextCursor: nextKey ?? null }
  }

  /**
   * The original run id of an accepted delivery with this event id, or null
   * (S-11 R17〔2026-12-29 补 · 安全审查〕: a repeat `x-infinia-event-id`
   * answers the original run instead of starting a new one). Newest-first
   * over the trigger's own bounded keys.
   */
  async acceptedRunIdForEvent(webhookId: string, eventId: string): Promise<string | null> {
    await this.ensureMigrated(webhookId)
    const keys = await this.store.list(webhookDeliveryPrefix(webhookId))
    for (let index = keys.length - 1; index >= 0; index -= 1) {
      const key = keys[index]
      if (key === undefined) break
      const record = decodeStoredWebhookDelivery(await this.store.get(key))
      if (record !== null && record.status === 'accepted' && record.eventId === eventId) {
        return record.runId ?? null
      }
    }
    return null
  }

  /** Drops the trigger's rows beyond the newest `WEBHOOK_LEDGER_RETENTION`. */
  private async prune(webhookId: string): Promise<void> {
    const keys = await this.store.list(webhookDeliveryPrefix(webhookId))
    const stale = keys.length - WEBHOOK_LEDGER_RETENTION
    for (let index = 0; index < stale; index += 1) {
      const key = keys[index]
      if (key !== undefined) await this.store.delete(key)
    }
  }

  /**
   * The one-time migration of the legacy global ledger rows of this trigger
   * into its own key space (R18〔2026-12-29 补〕), serialized per trigger.
   * Copies oldest → newest (legacy key order is time order), marks the
   * trigger migrated and deletes the legacy keys.
   */
  private async ensureMigrated(webhookId: string): Promise<void> {
    const pending = this.migrations.get(webhookId)
    if (pending !== undefined) return pending
    const task = this.migrate(webhookId).finally(() => {
      if (this.migrations.get(webhookId) === task) this.migrations.delete(webhookId)
    })
    this.migrations.set(webhookId, task)
    return task
  }

  private async migrate(webhookId: string): Promise<void> {
    if ((await this.store.get(webhookLedgerMigratedKey(webhookId))) !== null) return
    const ownPrefix = webhookDeliveryPrefix(webhookId)
    const legacyKeys = (await this.store.list(WEBHOOK_DELIVERY_PREFIX)).filter((key) => !key.startsWith(ownPrefix))
    const rows: Array<{ key: string; record: StoredWebhookDelivery }> = []
    for (const key of legacyKeys.slice(0, WEBHOOK_MIGRATION_SCAN_CAP)) {
      const record = decodeStoredWebhookDelivery(await this.store.get(key))
      if (record !== null && record.webhookId === webhookId) rows.push({ key, record })
    }
    for (const { record } of rows) {
      const seq = await this.store.nextCounter(webhookDeliveryCounterKey(webhookId))
      await this.store.set(webhookDeliveryKey(webhookId, seq), record as unknown as JsonValue)
    }
    // The marker precedes the legacy-key deletion: an interrupted migration
    // leaves the old rows in storage (recoverable by clearing the marker)
    // instead of duplicating rows.
    await this.store.set(webhookLedgerMigratedKey(webhookId), true)
    for (const { key } of rows) await this.store.delete(key)
  }
}
