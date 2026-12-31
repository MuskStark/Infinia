import { FakeStorePort, type JsonValue } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import {
  WEBHOOK_LEDGER_RETENTION,
  WEBHOOK_REJECTED_ROW_CAP,
  WEBHOOK_DELIVERY_PREFIX,
  decodeStoredWebhookDelivery,
  webhookDeliveryCounterKey,
  webhookDeliveryKey,
  webhookDeliveryPrefix,
  webhookLedgerMigratedKey,
  webhookRejectedCounterKey,
  type StoredWebhook,
  type StoredWebhookDelivery,
} from './webhook-record.js'
import { WebhookDeliveryLedger } from './webhook-ledger.js'

// The bounded delivery ledger (S-11 R18〔2026-12-29 补 · 安全审查〕): rejected
// rows stop being written past the per-trigger cap, retention keeps the
// newest 2000 rows per trigger, and the legacy global-key rows move into the
// trigger's own key space once, on first touch.

const T0 = new Date(2026, 11, 3, 8, 0, 0, 0).getTime()

function trigger(id: string): StoredWebhook {
  return { id, name: '入站钩子', workflowId: 'w_1', enabled: true, secret: 'a'.repeat(64), createdAt: new Date(T0).toISOString() }
}

function row(id: string, webhookId: string, at: string, status: 'accepted' | 'rejected'): StoredWebhookDelivery {
  return { id, at, webhookId, status, signatureOk: status === 'accepted' }
}

/** A legacy global-key row (pre-per-trigger layout): `webhooks/delivery/<20-digit seq>`. */
function legacyKey(seq: number): string {
  return `${WEBHOOK_DELIVERY_PREFIX}${String(seq).padStart(20, '0')}`
}

let deliveryCounter = 0

function nextDeliveryId(): string {
  deliveryCounter += 1
  return `d_${String(deliveryCounter).padStart(5, '0')}`
}

function ledgerOf(store: FakeStorePort): WebhookDeliveryLedger {
  return new WebhookDeliveryLedger({ store, generateDeliveryId: nextDeliveryId })
}

describe('WebhookDeliveryLedger (S-11 R18〔2026-12-29 补 · 安全审查〕)', () => {
  it('stops writing rejected rows past the cap but keeps counting them', async () => {
    const store = new FakeStorePort()
    const ledger = ledgerOf(store)
    const stored = trigger('wh_1')
    for (let index = 0; index < WEBHOOK_REJECTED_ROW_CAP + 5; index += 1) {
      await ledger.append(stored, new Date(T0 + index).toISOString(), { status: 'rejected', signatureOk: false, reason: 'WEBHOOK_SIGNATURE_INVALID' })
    }
    // Exactly the capped number of rows is stored, newest first (a page read
    // clamps into 1–100, so the count comes off the keys).
    const keys = await store.list(webhookDeliveryPrefix('wh_1'))
    expect(keys).toHaveLength(WEBHOOK_REJECTED_ROW_CAP)
    const newest = decodeStoredWebhookDelivery(await store.get(keys[keys.length - 1]!))
    expect(newest).toMatchObject({ status: 'rejected' })
    // The tally counter keeps counting past the cap; the accepted path is
    // untouched by it.
    expect(await store.get(webhookRejectedCounterKey('wh_1'))).toBe(WEBHOOK_REJECTED_ROW_CAP + 5)
    await ledger.append(stored, new Date(T0).toISOString(), { status: 'accepted', signatureOk: true, runId: 'r_1' })
    const after = await ledger.list('wh_1', { limit: 100 })
    expect(after.items[0]).toMatchObject({ status: 'accepted', runId: 'r_1' })
  })

  it('prunes the ledger to the newest rows per trigger, never rewinding the seq', async () => {
    const store = new FakeStorePort()
    const ledger = ledgerOf(store)
    const stored = trigger('wh_1')
    const total = WEBHOOK_LEDGER_RETENTION + 3
    for (let index = 1; index <= total; index += 1) {
      await ledger.append(stored, new Date(T0 + index).toISOString(), { status: 'accepted', signatureOk: true, runId: `r_${index}` })
    }
    // The newest 2000 rows stay; seq 1 and its neighbours are pruned.
    const keys = await store.list(webhookDeliveryPrefix('wh_1'))
    expect(keys).toHaveLength(WEBHOOK_LEDGER_RETENTION)
    expect(await store.get(webhookDeliveryKey('wh_1', 1))).toBeNull()
    expect(await store.get(webhookDeliveryKey('wh_1', 3))).toBeNull()
    const oldest = decodeStoredWebhookDelivery(await store.get(webhookDeliveryKey('wh_1', total - WEBHOOK_LEDGER_RETENTION + 1)))
    const newest = decodeStoredWebhookDelivery(await store.get(webhookDeliveryKey('wh_1', total)))
    expect(oldest?.runId).toBe(`r_${total - WEBHOOK_LEDGER_RETENTION + 1}`)
    expect(newest?.runId).toBe(`r_${total}`)
    // The counter was never rewound, so the next append continues after the
    // pruned seqs.
    expect(await store.get(webhookDeliveryCounterKey('wh_1'))).toBe(total)
    await ledger.append(stored, new Date(T0).toISOString(), { status: 'accepted', signatureOk: true, runId: 'r_next' })
    const raw = decodeStoredWebhookDelivery(await store.get(webhookDeliveryKey('wh_1', total + 1)))
    expect(raw?.runId).toBe('r_next')
  })

  it('moves the legacy global-key rows into the trigger key space once', async () => {
    const store = new FakeStorePort()
    const ledger = ledgerOf(store)
    // Three legacy rows of wh_1 interleaved with two of wh_2.
    const legacy: Array<[number, StoredWebhookDelivery]> = [
      [1, row('d_1', 'wh_1', '2026-12-03T08:00:01Z', 'rejected')],
      [2, row('d_2', 'wh_2', '2026-12-03T08:00:02Z', 'accepted')],
      [3, row('d_3', 'wh_1', '2026-12-03T08:00:03Z', 'accepted')],
      [4, row('d_4', 'wh_1', '2026-12-03T08:00:04Z', 'accepted')],
      [5, row('d_5', 'wh_2', '2026-12-03T08:00:05Z', 'rejected')],
    ]
    for (const [seq, record] of legacy) {
      await store.set(legacyKey(seq), record as unknown as JsonValue)
    }
    // Reading wh_1 migrates exactly its own rows, oldest → newest, and
    // deletes the legacy keys.
    const page = await ledger.list('wh_1')
    expect(page.items.map((item) => item.id)).toEqual(['d_4', 'd_3', 'd_1'])
    expect(await store.get(webhookLedgerMigratedKey('wh_1'))).toBe(true)
    expect(await store.get(legacyKey(1))).toBeNull()
    expect(await store.get(legacyKey(3))).toBeNull()
    expect(await store.get(legacyKey(4))).toBeNull()
    // The other trigger's legacy rows stay until its own first touch.
    expect(await store.get(legacyKey(2))).not.toBeNull()
    expect(await store.get(webhookLedgerMigratedKey('wh_2'))).toBeNull()
    const other = await ledger.list('wh_2')
    expect(other.items.map((item) => item.id)).toEqual(['d_5', 'd_2'])
    expect(await store.get(legacyKey(2))).toBeNull()
    // A fresh append continues after the migrated seqs.
    await ledger.append(trigger('wh_1'), '2026-12-03T09:00:00Z', { status: 'accepted', signatureOk: true, runId: 'r_9' })
    const raw = decodeStoredWebhookDelivery(await store.get(webhookDeliveryKey('wh_1', 4)))
    expect(raw?.runId).toBe('r_9')
    expect(await store.get(webhookDeliveryCounterKey('wh_1'))).toBe(4)
  })

  it('keeps each trigger\'s rows isolated and the counter keys outside the ledger prefix', async () => {
    const store = new FakeStorePort()
    const ledger = ledgerOf(store)
    await ledger.append(trigger('wh_1'), '2026-12-03T08:00:01Z', { status: 'accepted', signatureOk: true, runId: 'r_1' })
    await ledger.append(trigger('wh_2'), '2026-12-03T08:00:02Z', { status: 'accepted', signatureOk: true, runId: 'r_2' })
    const first = await ledger.list('wh_1')
    const second = await ledger.list('wh_2')
    expect(first.items.map((item) => item.runId)).toEqual(['r_1'])
    expect(second.items.map((item) => item.runId)).toEqual(['r_2'])
    // Both triggers share the global prefix, but each page walks only its
    // own per-trigger key space (the seq counters start at 1 per trigger).
    expect(await store.get(webhookDeliveryKey('wh_1', 1))).not.toBeNull()
    expect(await store.get(webhookDeliveryKey('wh_2', 1))).not.toBeNull()
    expect(await store.get(webhookDeliveryCounterKey('wh_1'))).toBe(1)
    expect(await store.get(webhookDeliveryCounterKey('wh_2'))).toBe(1)
  })
})
