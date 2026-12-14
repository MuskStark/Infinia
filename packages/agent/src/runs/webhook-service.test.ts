import { createHmac } from 'node:crypto'

import {
  FakeClock,
  FakeStorePort,
  type ByteSource,
  type CreateWebhookBody,
  type JsonValue,
  type Run,
  type RunTrigger,
  type SandboxLevel,
  type WebhookTrigger,
} from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { WorkflowError } from '../workflow/run-store.js'
import { decodeStoredWebhookDelivery, webhookDeliveryKey } from './webhook-record.js'
import { WebhookError, WebhookService, type WebhookWorkflowPort } from './webhook-service.js'

// S-11 R17/R18〔2026-12-14 补〕 (card W2): webhook-trigger CRUD with the
// create/rotate-only secret, and the unauthenticated inbound `receive` with
// HMAC-SHA256 signature verification, delivery rows and coded errors. The
// expected signatures below are produced with node:crypto so the WebCrypto
// facility is pinned against a second implementation.

const T0 = new Date(2026, 11, 3, 8, 0, 0, 0).getTime()

function runShape(id: string, workflowId: string, trigger: RunTrigger): Run {
  return {
    id,
    workflowId,
    status: 'running',
    trigger,
    input: {},
    steps: [],
    startedAt: new Date().toISOString(),
  }
}

class FakeWorkflows {
  readonly existsSet = new Set<string>(['w_1'])
  readonly started: Array<{ workflowId: string; input?: JsonValue; sandbox?: SandboxLevel; trigger: RunTrigger }> = []
  failNext: { code: 'BUDGET_EXHAUSTED' | 'UNPROCESSABLE_WORKFLOW_INVALID'; message: string } | null = null
  private counter = 0

  readonly port: WebhookWorkflowPort = {
    exists: async (workflowId) => this.existsSet.has(workflowId),
    startRunForTrigger: async (request) => {
      this.started.push({ ...request })
      if (!this.existsSet.has(request.workflowId)) {
        throw new WorkflowError('WORKFLOW_NOT_FOUND', `no workflow named "${request.workflowId}" is recorded`)
      }
      if (this.failNext !== null) throw new WorkflowError(this.failNext.code, this.failNext.message)
      this.counter += 1
      return runShape(`r_${this.counter}`, request.workflowId, request.trigger)
    },
  }
}

/** Deterministic but call-distinct 32-byte secrets: each byte mixes the call counter. */
const random: ByteSource = (() => {
  let call = 0
  return {
    bytes: (count) => {
      call += 1
      return Uint8Array.from({ length: count }, (_, i) => (i + call * 37 + 1) % 251)
    },
  }
})()

interface Rig {
  store: FakeStorePort
  clock: FakeClock
  workflows: FakeWorkflows
  service: WebhookService
}

function rig(): Rig {
  const store = new FakeStorePort()
  const clock = new FakeClock(T0)
  const workflows = new FakeWorkflows()
  let webhookCounter = 0
  let deliveryCounter = 0
  const service = new WebhookService({
    store,
    clock,
    workflows: workflows.port,
    random,
    generateWebhookId: () => `wh_${String(++webhookCounter).padStart(3, '0')}`,
    generateDeliveryId: () => `d_${String(++deliveryCounter).padStart(3, '0')}`,
  })
  return { store, clock, workflows, service }
}

async function createOk(
  service: WebhookService,
  overrides: Partial<CreateWebhookBody> = {},
  publicBase = 'https://example.test',
): Promise<WebhookTrigger> {
  return service.createWebhook({ name: '入站钩子', workflowId: 'w_1', ...overrides }, publicBase)
}

/** The lowercase-hex HMAC-SHA256 the sender computes (node:crypto reference). */
function expectedSignature(secretHex: string, body: string): string {
  return createHmac('sha256', Buffer.from(secretHex, 'hex')).update(body, 'utf8').digest('hex')
}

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

describe('WebhookService.receive (S-11 R17 入站)', () => {
  it('a signed delivery starts a webhook-triggered run and writes one accepted row', async () => {
    const { service, workflows, store } = rig()
    const created = await createOk(service)
    const body = JSON.stringify({ topic: '周报', path: 'a.md' })
    const accepted = await service.receive(
      'wh_001',
      new TextEncoder().encode(body),
      expectedSignature(created.secret!, body),
      undefined,
    )
    expect(accepted.runId).toBe('r_1')
    expect(workflows.started[0]?.trigger).toBe('webhook')
    expect(workflows.started[0]?.input).toEqual({ topic: '周报', path: 'a.md' })
    const rows = await service.listDeliveries('wh_001')
    expect(rows.items).toHaveLength(1)
    expect(rows.items[0]).toMatchObject({ status: 'accepted', runId: 'r_1' })
    expect(rows.items[0]?.reason).toBeUndefined()
    // The stored row records the audit internals (signatureOk) that the wire shape omits.
    const stored = decodeStoredWebhookDelivery(await store.get(webhookDeliveryKey(1)))
    expect(stored?.signatureOk).toBe(true)
    expect(stored?.webhookId).toBe('wh_001')
  })

  it('the x-infinia-event header joins the body as input.event', async () => {
    const { service, workflows } = rig()
    const created = await createOk(service)
    const body = JSON.stringify({ topic: '周报' })
    await service.receive(
      'wh_001',
      new TextEncoder().encode(body),
      expectedSignature(created.secret!, body),
      'deploy.finished',
    )
    expect(workflows.started[0]?.input).toEqual({ topic: '周报', event: 'deploy.finished' })
  })

  it("the trigger's own input is the default; body keys override it (R17 as revised)", async () => {
    const { service, workflows } = rig()
    const created = await createOk(service, { input: { path: 'a.md', topic: 'default' } })
    const body = JSON.stringify({ topic: '周报' })
    await service.receive('wh_001', new TextEncoder().encode(body), expectedSignature(created.secret!, body), undefined)
    expect(workflows.started[0]?.input).toEqual({ path: 'a.md', topic: '周报' })
  })

  it('a non-object trigger input is ignored under the body', async () => {
    const { service, workflows } = rig()
    const created = await createOk(service, { input: 'not an object' })
    const body = JSON.stringify({ topic: '周报' })
    await service.receive('wh_001', new TextEncoder().encode(body), expectedSignature(created.secret!, body), undefined)
    expect(workflows.started[0]?.input).toEqual({ topic: '周报' })
  })

  it('a mismatched or missing signature answers WEBHOOK_SIGNATURE_INVALID with a rejected row', async () => {
    const { service, workflows } = rig()
    const created = await createOk(service)
    const body = JSON.stringify({ topic: '周报' })
    await expect(
      service.receive('wh_001', new TextEncoder().encode(body), '0'.repeat(64), undefined),
    ).rejects.toMatchObject({ code: 'WEBHOOK_SIGNATURE_INVALID' })
    await expect(
      service.receive('wh_001', new TextEncoder().encode(body), undefined, undefined),
    ).rejects.toMatchObject({ code: 'WEBHOOK_SIGNATURE_INVALID' })
    // A signature for a different body fails too.
    await expect(
      service.receive('wh_001', new TextEncoder().encode(body), expectedSignature(created.secret!, '{"other":1}'), undefined),
    ).rejects.toMatchObject({ code: 'WEBHOOK_SIGNATURE_INVALID' })
    expect(workflows.started).toHaveLength(0)
    const rows = await service.listDeliveries('wh_001')
    expect(rows.items).toHaveLength(3)
    expect(rows.items.every((row) => row.status === 'rejected' && row.reason === 'WEBHOOK_SIGNATURE_INVALID')).toBe(true)
  })

  it('an unknown or disabled trigger answers WEBHOOK_NOT_FOUND and writes no delivery row', async () => {
    const { service } = rig()
    await expect(
      service.receive('wh_missing', new TextEncoder().encode('{}'), undefined, undefined),
    ).rejects.toMatchObject({ code: 'WEBHOOK_NOT_FOUND' })
    await createOk(service)
    await service.updateWebhook('wh_001', { name: 'x', workflowId: 'w_1', enabled: false })
    await expect(
      service.receive('wh_001', new TextEncoder().encode('{}'), undefined, undefined),
    ).rejects.toMatchObject({ code: 'WEBHOOK_NOT_FOUND' })
    const rows = await service.listDeliveries('wh_001')
    expect(rows.items).toHaveLength(0)
  })

  it('a body that is not a JSON object answers INVALID_BODY with a rejected row', async () => {
    const { service } = rig()
    const created = await createOk(service)
    const signatureOf = (raw: string) => expectedSignature(created.secret!, raw)
    await expect(
      service.receive('wh_001', new TextEncoder().encode('[1,2]'), signatureOf('[1,2]'), undefined),
    ).rejects.toMatchObject({ code: 'INVALID_BODY' })
    await expect(
      service.receive('wh_001', new TextEncoder().encode('not json'), signatureOf('not json'), undefined),
    ).rejects.toMatchObject({ code: 'INVALID_BODY' })
    const rows = await service.listDeliveries('wh_001')
    expect(rows.items).toHaveLength(2)
    expect(rows.items.every((row) => row.status === 'rejected' && row.reason === 'INVALID_BODY')).toBe(true)
  })

  it('a body over 64 KiB answers INVALID_BODY with a rejected row', async () => {
    const { service } = rig()
    const created = await createOk(service)
    const big = JSON.stringify({ blob: 'x'.repeat(64 * 1024) })
    await expect(
      service.receive('wh_001', new TextEncoder().encode(big), expectedSignature(created.secret!, big), undefined),
    ).rejects.toMatchObject({ code: 'INVALID_BODY' })
    // Exactly 64 KiB of JSON object is accepted.
    const edge = JSON.stringify({ pad: 'y'.repeat(64 * 1024 - 10) })
    expect(new TextEncoder().encode(edge).byteLength).toBe(64 * 1024)
    await expect(
      service.receive('wh_001', new TextEncoder().encode(edge), expectedSignature(created.secret!, edge), undefined),
    ).resolves.toMatchObject({ runId: 'r_1' })
  })

  it('a deleted workflow answers WORKFLOW_NOT_FOUND with a rejected row', async () => {
    const { service, workflows } = rig()
    const created = await createOk(service)
    workflows.existsSet.delete('w_1')
    const body = JSON.stringify({})
    await expect(
      service.receive('wh_001', new TextEncoder().encode(body), expectedSignature(created.secret!, body), undefined),
    ).rejects.toMatchObject({ code: 'WORKFLOW_NOT_FOUND' })
    const rows = await service.listDeliveries('wh_001')
    expect(rows.items[0]).toMatchObject({ status: 'rejected', reason: 'WORKFLOW_NOT_FOUND' })
  })

  it('a runner-rejected start writes its rejected row and rethrows the coded error', async () => {
    const { service, workflows } = rig()
    const created = await createOk(service)
    const body = JSON.stringify({})
    const signature = () => expectedSignature(created.secret!, body)
    workflows.failNext = { code: 'BUDGET_EXHAUSTED', message: 'budget used up' }
    await expect(
      service.receive('wh_001', new TextEncoder().encode(body), signature(), undefined),
    ).rejects.toMatchObject({ code: 'BUDGET_EXHAUSTED' })
    workflows.failNext = { code: 'UNPROCESSABLE_WORKFLOW_INVALID', message: 'input invalid' }
    await expect(
      service.receive('wh_001', new TextEncoder().encode(body), signature(), undefined),
    ).rejects.toMatchObject({ code: 'UNPROCESSABLE_WORKFLOW_INVALID' })
    const rows = await service.listDeliveries('wh_001')
    expect(rows.items.map((row) => row.reason)).toEqual(['UNPROCESSABLE_WORKFLOW_INVALID', 'BUDGET_EXHAUSTED'])
    expect(rows.items.every((row) => row.status === 'rejected')).toBe(true)
  })

  it('the delivered run inherits the trigger sandbox', async () => {
    const { service, workflows } = rig()
    const created = await createOk(service, { sandbox: 'full-access' })
    const body = JSON.stringify({})
    await service.receive('wh_001', new TextEncoder().encode(body), expectedSignature(created.secret!, body), undefined)
    expect(workflows.started[0]?.sandbox).toBe('full-access')
  })
})

describe('WebhookService.listDeliveries (S-11 R18)', () => {
  async function rigWithRows(): Promise<Rig> {
    const environment = rig()
    const created = await createOk(environment.service)
    const body = JSON.stringify({})
    for (let i = 0; i < 5; i += 1) {
      environment.clock.advance(1_000)
      if (i === 1) {
        await expect(
          environment.service.receive('wh_001', new TextEncoder().encode(body), 'bad', undefined),
        ).rejects.toMatchObject({ code: 'WEBHOOK_SIGNATURE_INVALID' })
        continue
      }
      await environment.service.receive(
        'wh_001',
        new TextEncoder().encode(body),
        expectedSignature(created.secret!, body),
        undefined,
      )
    }
    return environment
  }

  it('answers newest first with clamped limits and a keyset cursor', async () => {
    const { service } = await rigWithRows()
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
  })

  it('unknown trigger ids answer WEBHOOK_NOT_FOUND (route-table row)', async () => {
    const { service } = rig()
    await expect(service.listDeliveries('wh_none')).rejects.toMatchObject({ code: 'WEBHOOK_NOT_FOUND' })
  })
})
