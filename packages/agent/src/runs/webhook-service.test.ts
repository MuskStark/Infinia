import { describe, expect, it } from 'vitest'

import { FakeStorePort } from '@infinia/v2-protocol'

import { WebhookError, WebhookService } from './webhook-service.js'
import { T0, createOk, rig, signedHeaders } from './webhook-test-support.js'
import { webhookDeliveryKey } from './webhook-record.js'

// S-11 R17/R18〔2026-12-14 补〕 (card W2), card R18〔2026-12-29 补 · 安全审查〕
// for the per-trigger ledger: webhook-trigger CRUD with the create/rotate-only
// secret, and the delivery ledger paged inside the trigger's own key space.
// The inbound `receive` contract lives in webhook-receive.test.ts, the ledger
// bounds in webhook-ledger.test.ts; the signing helpers come from the shared
// test support module.

describe('WebhookService CRUD (S-11 R17)', () => {
  it('creates a trigger: wh_ id, plaintext secret only here, publicUrl from the base', async () => {
    const { service } = rig()
    const created = await createOk(service, { input: { path: 'a.md' }, sandbox: 'read-only' })
    expect(created.id).toBe('wh_001')
    expect(created.enabled).toBe(true)
    expect(created.secret).toMatch(/^[0-9a-f]{64}$/)
    expect(created.publicUrl).toBe('https://example.test/api/v1/hooks/wh_001')
    expect(created.createdAt).toBe(new Date(T0).toISOString())
    // The stored record holds the secret; every other answer omits it.
    const fetched = await service.getWebhook('wh_001')
    expect(fetched.secret).toBeUndefined()
    expect(fetched.input).toEqual({ path: 'a.md' })
    expect(fetched.sandbox).toBe('read-only')
    const list = await service.listWebhooks({ limit: 10 }, 'https://example.test')
    expect(list.items[0]?.secret).toBeUndefined()
    expect(list.nextCursor).toBeNull()
  })

  it('create with an unknown workflowId answers INVALID_WORKFLOW_ID', async () => {
    const { service } = rig()
    const error = await service
      .createWebhook({ name: 'x', workflowId: 'w_missing' })
      .catch((caught: unknown) => caught)
    expect((error as WebhookError).code).toBe('INVALID_WORKFLOW_ID')
  })

  it('PUT replaces the mutable fields whole: absent input/sandbox are cleared', async () => {
    const { service, store } = rig()
    await createOk(service, { input: { path: 'a.md' }, sandbox: 'read-only' })
    const updated = await service.updateWebhook('wh_001', {
      name: '改名',
      workflowId: 'w_1',
      enabled: false,
    })
    expect(updated.name).toBe('改名')
    expect(updated.enabled).toBe(false)
    expect(updated.input).toBeUndefined()
    expect(updated.sandbox).toBeUndefined()
    // PUT keeps the stored secret; only rotate changes it.
    const raw = (await store.get('webhooks/item/wh_001')) as Record<string, unknown>
    expect(typeof raw.secret).toBe('string')
    expect(await service.getWebhook('wh_001')).toMatchObject({ id: 'wh_001', enabled: false })
  })

  it('PUT with an unknown workflowId answers INVALID_WORKFLOW_ID; GET unknown is WEBHOOK_NOT_FOUND', async () => {
    const { service } = rig()
    await createOk(service)
    const error = await service
      .updateWebhook('wh_001', { name: 'x', workflowId: 'w_missing', enabled: true })
      .catch((caught: unknown) => caught)
    expect((error as WebhookError).code).toBe('INVALID_WORKFLOW_ID')
    const missing = await service.getWebhook('wh_none').catch((caught: unknown) => caught)
    expect((missing as WebhookError).code).toBe('WEBHOOK_NOT_FOUND')
  })

  it('rotate answers a new plaintext secret and invalidates the old one', async () => {
    const { service, store } = rig()
    const created = await createOk(service)
    const rotated = await service.rotateWebhook('wh_001')
    expect(rotated.secret).toMatch(/^[0-9a-f]{64}$/)
    expect(rotated.secret).not.toBe(created.secret)
    expect(await service.getWebhook('wh_001').then((r) => r.secret)).toBeUndefined()
    // The stored secret really changed.
    const raw = await store.get('webhooks/item/wh_001')
    expect((raw as Record<string, unknown>).secret).toBe(rotated.secret)
  })

  it('DELETE removes the trigger and unknown ids answer WEBHOOK_NOT_FOUND', async () => {
    const { service } = rig()
    await createOk(service)
    await expect(service.deleteWebhook('wh_001')).resolves.toBeUndefined()
    await expect(service.deleteWebhook('wh_001')).rejects.toMatchObject({ code: 'WEBHOOK_NOT_FOUND' })
  })

  it('lists newest first with a cursor page', async () => {
    const { service, clock } = rig()
    await createOk(service)
    clock.advance(1_000)
    await service.createWebhook({ name: '第二', workflowId: 'w_1' })
    const page = await service.listWebhooks({ limit: 1 })
    expect(page.items.map((item) => item.id)).toEqual(['wh_002'])
    expect(page.nextCursor).toBe('wh_002')
    const next = await service.listWebhooks({ limit: 1, cursor: page.nextCursor ?? '' })
    expect(next.items.map((item) => item.id)).toEqual(['wh_001'])
    expect(next.nextCursor).toBeNull()
  })
})

describe('WebhookService.listDeliveries (S-11 R18)', () => {
  async function rigWithRows(): Promise<{ store: FakeStorePort; service: WebhookService }> {
    const environment = rig()
    const created = await createOk(environment.service)
    const body = JSON.stringify({})
    for (let i = 0; i < 5; i += 1) {
      environment.clock.advance(1_000)
      if (i === 1) {
        await environment.service
          .receive('wh_001', new TextEncoder().encode(body), 'bad', new Date(T0).toISOString(), `evt-bad-${i}`, undefined)
          .catch(() => undefined)
        continue
      }
      const headers = signedHeaders(created.secret!, body, { eventId: `evt-${i}` })
      await environment.service.receive(
        'wh_001',
        new TextEncoder().encode(body),
        headers['x-infinia-signature'],
        headers['x-infinia-timestamp'],
        headers['x-infinia-event-id'],
        undefined,
      )
    }
    return { store: environment.store, service: environment.service }
  }

  it('answers newest first with clamped limits and a keyset cursor', async () => {
    const { service, store } = await rigWithRows()
    const first = await service.listDeliveries('wh_001', { limit: 2 })
    expect(first.items).toHaveLength(2)
    expect(first.items[0]?.status).toBe('accepted')
    expect(first.items[0]!.at >= first.items[1]!.at).toBe(true)
    expect(first.nextCursor).not.toBeNull()
    const second = await service.listDeliveries('wh_001', { limit: 2, cursor: first.nextCursor ?? '' })
    expect(second.items).toHaveLength(2)
    expect(second.items[0]!.at >= second.items[1]!.at).toBe(true)
    expect(second.items[0]?.id).not.toBe(first.items[0]?.id)
    const last = await service.listDeliveries('wh_001', { limit: 100, cursor: second.nextCursor ?? '' })
    expect(last.items).toHaveLength(1)
    expect(last.nextCursor).toBeNull()
    // limit clamps into 1–100: the whole ledger here is 5 rows (4 accepted + 1 rejected).
    const clamped = await service.listDeliveries('wh_001', { limit: 500 })
    expect(clamped.items).toHaveLength(5)
    // The rows live in the trigger's own key space (R18〔2026-12-29 补〕) —
    // a page read walks only these keys.
    for (let seq = 1; seq <= 5; seq += 1) {
      expect(await store.get(webhookDeliveryKey('wh_001', seq))).not.toBeNull()
    }
  })

  it('unknown trigger ids answer WEBHOOK_NOT_FOUND (route-table row)', async () => {
    const { service } = rig()
    await expect(service.listDeliveries('wh_none')).rejects.toMatchObject({ code: 'WEBHOOK_NOT_FOUND' })
  })
})
