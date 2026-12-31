import { describe, expect, it } from 'vitest'

import type { Run } from '@infinia/v2-protocol'

import {
  WEBHOOK_RATE_WINDOW_LIMIT,
  decodeStoredWebhookDelivery,
  decodeStoredWebhookEventClaim,
  webhookDeliveryCounterKey,
  webhookDeliveryKey,
  webhookEventClaimKey,
} from './webhook-record.js'
import type { WebhookWorkflowPort } from './webhook-service.js'
import { createOk, expectedSignature, rig, runShape, signedHeaders, T0, T0_ISO } from './webhook-test-support.js'

// S-11 R17 入站 (card W2) with the signing triple of R17〔2026-12-29 补 ·
// 安全审查〕: HMAC-SHA256 over `<timestamp>\n<event-id>\n` + raw body, the
// ±5-minute skew window, the per-trigger fixed-window delivery budget and
// the event-id replay (a repeat event id answers the original run without a
// new run or row).

describe('WebhookService.receive (S-11 R17 入站)', () => {
  it('a signed delivery starts a webhook-triggered run and writes one accepted row', async () => {
    const { service, workflows, store } = rig()
    const created = await createOk(service)
    const body = JSON.stringify({ topic: '周报', path: 'a.md' })
    const headers = signedHeaders(created.secret!, body, { eventId: 'evt-1' })
    const accepted = await service.receive(
      'wh_001',
      new TextEncoder().encode(body),
      headers['x-infinia-signature'],
      headers['x-infinia-timestamp'],
      headers['x-infinia-event-id'],
      undefined,
    )
    expect(accepted.runId).toBe('r_1')
    expect(accepted.replayed).toBeUndefined()
    expect(workflows.started[0]?.trigger).toBe('webhook')
    expect(workflows.started[0]?.input).toEqual({ topic: '周报', path: 'a.md' })
    const rows = await service.listDeliveries('wh_001')
    expect(rows.items).toHaveLength(1)
    expect(rows.items[0]).toMatchObject({ status: 'accepted', runId: 'r_1' })
    expect(rows.items[0]?.reason).toBeUndefined()
    // The stored row records the audit internals (signatureOk, the event id)
    // that the wire shape omits.
    const stored = decodeStoredWebhookDelivery(await store.get(webhookDeliveryKey('wh_001', 1)))
    expect(stored?.signatureOk).toBe(true)
    expect(stored?.webhookId).toBe('wh_001')
    expect(stored?.eventId).toBe('evt-1')
  })

  it('the x-infinia-event header joins the body as input.event', async () => {
    const { service, workflows } = rig()
    const created = await createOk(service)
    const body = JSON.stringify({ topic: '周报' })
    const headers = signedHeaders(created.secret!, body)
    await service.receive(
      'wh_001',
      new TextEncoder().encode(body),
      headers['x-infinia-signature'],
      headers['x-infinia-timestamp'],
      headers['x-infinia-event-id'],
      'deploy.finished',
    )
    expect(workflows.started[0]?.input).toEqual({ topic: '周报', event: 'deploy.finished' })
  })

  it("the trigger's own input is the default; body keys override it (R17 as revised)", async () => {
    const { service, workflows } = rig()
    const created = await createOk(service, { input: { path: 'a.md', topic: 'default' } })
    const body = JSON.stringify({ topic: '周报' })
    const headers = signedHeaders(created.secret!, body)
    await service.receive(
      'wh_001',
      new TextEncoder().encode(body),
      headers['x-infinia-signature'],
      headers['x-infinia-timestamp'],
      headers['x-infinia-event-id'],
      undefined,
    )
    expect(workflows.started[0]?.input).toEqual({ path: 'a.md', topic: '周报' })
  })

  it('a non-object trigger input is ignored under the body', async () => {
    const { service, workflows } = rig()
    const created = await createOk(service, { input: 'not an object' })
    const body = JSON.stringify({ topic: '周报' })
    const headers = signedHeaders(created.secret!, body)
    await service.receive(
      'wh_001',
      new TextEncoder().encode(body),
      headers['x-infinia-signature'],
      headers['x-infinia-timestamp'],
      headers['x-infinia-event-id'],
      undefined,
    )
    expect(workflows.started[0]?.input).toEqual({ topic: '周报' })
  })

  it('a mismatched, missing or old-style signature answers WEBHOOK_SIGNATURE_INVALID with a rejected row', async () => {
    const { service, workflows } = rig()
    const created = await createOk(service)
    const body = JSON.stringify({ topic: '周报' })
    await expect(
      service.receive('wh_001', new TextEncoder().encode(body), '0'.repeat(64), T0_ISO, 'evt-a', undefined),
    ).rejects.toMatchObject({ code: 'WEBHOOK_SIGNATURE_INVALID' })
    await expect(
      service.receive('wh_001', new TextEncoder().encode(body), undefined, T0_ISO, 'evt-a', undefined),
    ).rejects.toMatchObject({ code: 'WEBHOOK_SIGNATURE_INVALID' })
    // A signature for a different body fails too.
    await expect(
      service.receive(
        'wh_001',
        new TextEncoder().encode(body),
        expectedSignature(created.secret!, '{"other":1}'),
        T0_ISO,
        'evt-a',
        undefined,
      ),
    ).rejects.toMatchObject({ code: 'WEBHOOK_SIGNATURE_INVALID' })
    // The old scheme — the HMAC over the body alone — no longer verifies.
    await expect(
      service.receive(
        'wh_001',
        new TextEncoder().encode(body),
        expectedSignature(created.secret!, body),
        T0_ISO,
        'evt-a',
        undefined,
      ),
    ).rejects.toMatchObject({ code: 'WEBHOOK_SIGNATURE_INVALID' })
    expect(workflows.started).toHaveLength(0)
    const rows = await service.listDeliveries('wh_001')
    expect(rows.items).toHaveLength(4)
    expect(rows.items.every((row) => row.status === 'rejected' && row.reason === 'WEBHOOK_SIGNATURE_INVALID')).toBe(true)
  })

  it('a missing or empty timestamp/event-id header answers WEBHOOK_SIGNATURE_INVALID (R17〔2026-12-29 补〕)', async () => {
    const { service, workflows } = rig()
    const created = await createOk(service)
    const body = JSON.stringify({ topic: '周报' })
    const headers = signedHeaders(created.secret!, body)
    await expect(
      service.receive('wh_001', new TextEncoder().encode(body), headers['x-infinia-signature'], undefined, headers['x-infinia-event-id'], undefined),
    ).rejects.toMatchObject({ code: 'WEBHOOK_SIGNATURE_INVALID' })
    await expect(
      service.receive('wh_001', new TextEncoder().encode(body), headers['x-infinia-signature'], headers['x-infinia-timestamp'], undefined, undefined),
    ).rejects.toMatchObject({ code: 'WEBHOOK_SIGNATURE_INVALID' })
    await expect(
      service.receive('wh_001', new TextEncoder().encode(body), headers['x-infinia-signature'], '', headers['x-infinia-event-id'], undefined),
    ).rejects.toMatchObject({ code: 'WEBHOOK_SIGNATURE_INVALID' })
    expect(workflows.started).toHaveLength(0)
    const rows = await service.listDeliveries('wh_001')
    expect(rows.items).toHaveLength(3)
    expect(rows.items.every((row) => row.status === 'rejected' && row.reason === 'WEBHOOK_SIGNATURE_INVALID')).toBe(true)
    expect(rows.items.every((row) => row.runId === undefined)).toBe(true)
  })

  it('a timestamp outside the ±5-minute skew window answers WEBHOOK_SIGNATURE_INVALID (R17〔2026-12-29 补〕)', async () => {
    const { service, workflows } = rig()
    const created = await createOk(service)
    const body = JSON.stringify({ topic: '周报' })
    // Six minutes behind and ahead both fail; four minutes behind passes.
    const stale = signedHeaders(created.secret!, body, { timestamp: new Date(T0 - 6 * 60 * 1000).toISOString() })
    await expect(
      service.receive('wh_001', new TextEncoder().encode(body), stale['x-infinia-signature'], stale['x-infinia-timestamp'], stale['x-infinia-event-id'], undefined),
    ).rejects.toMatchObject({ code: 'WEBHOOK_SIGNATURE_INVALID' })
    const ahead = signedHeaders(created.secret!, body, { timestamp: new Date(T0 + 6 * 60 * 1000).toISOString() })
    await expect(
      service.receive('wh_001', new TextEncoder().encode(body), ahead['x-infinia-signature'], ahead['x-infinia-timestamp'], ahead['x-infinia-event-id'], undefined),
    ).rejects.toMatchObject({ code: 'WEBHOOK_SIGNATURE_INVALID' })
    const unparseable = signedHeaders(created.secret!, body, { timestamp: 'yesterday' })
    await expect(
      service.receive('wh_001', new TextEncoder().encode(body), unparseable['x-infinia-signature'], unparseable['x-infinia-timestamp'], unparseable['x-infinia-event-id'], undefined),
    ).rejects.toMatchObject({ code: 'WEBHOOK_SIGNATURE_INVALID' })
    const inside = signedHeaders(created.secret!, body, { timestamp: new Date(T0 - 4 * 60 * 1000).toISOString(), eventId: 'evt-inside' })
    await expect(
      service.receive('wh_001', new TextEncoder().encode(body), inside['x-infinia-signature'], inside['x-infinia-timestamp'], inside['x-infinia-event-id'], undefined),
    ).resolves.toMatchObject({ runId: 'r_1' })
    expect(workflows.started).toHaveLength(1)
  })

  it('a repeat event id replays the original run without a new run or row (R17〔2026-12-29 补〕)', async () => {
    const { service, workflows, clock } = rig()
    const created = await createOk(service)
    const body = JSON.stringify({ topic: '周报' })
    const headers = signedHeaders(created.secret!, body, { eventId: 'evt-same' })
    const first = await service.receive(
      'wh_001',
      new TextEncoder().encode(body),
      headers['x-infinia-signature'],
      headers['x-infinia-timestamp'],
      headers['x-infinia-event-id'],
      undefined,
    )
    expect(first.runId).toBe('r_1')
    // Much later — inside the skew window, so the signature still verifies.
    clock.advance(60_000)
    const replay = await service.receive(
      'wh_001',
      new TextEncoder().encode(body),
      headers['x-infinia-signature'],
      headers['x-infinia-timestamp'],
      headers['x-infinia-event-id'],
      undefined,
    )
    expect(replay).toEqual({ runId: 'r_1', replayed: true })
    expect(workflows.started).toHaveLength(1)
    const rows = await service.listDeliveries('wh_001')
    expect(rows.items).toHaveLength(1)
    // A different event id with the same body is a fresh delivery.
    const second = signedHeaders(created.secret!, body, { eventId: 'evt-other' })
    await expect(
      service.receive('wh_001', new TextEncoder().encode(body), second['x-infinia-signature'], second['x-infinia-timestamp'], second['x-infinia-event-id'], undefined),
    ).resolves.toMatchObject({ runId: 'r_2' })
    expect(workflows.started).toHaveLength(2)
  })

  it('two concurrent signed deliveries leave two rows and the counter advanced by exactly 2 (〔2026-12-29 补 · 安全审查〕)', async () => {
    const { service, workflows, store } = rig()
    const created = await createOk(service)
    const body = JSON.stringify({ topic: '周报' })
    const first = signedHeaders(created.secret!, body, { eventId: 'evt-a' })
    const second = signedHeaders(created.secret!, body, { eventId: 'evt-b' })
    const [left, right] = await Promise.all([
      service.receive('wh_001', new TextEncoder().encode(body), first['x-infinia-signature'], first['x-infinia-timestamp'], first['x-infinia-event-id'], undefined),
      service.receive('wh_001', new TextEncoder().encode(body), second['x-infinia-signature'], second['x-infinia-timestamp'], second['x-infinia-event-id'], undefined),
    ])
    expect(new Set([left.runId, right.runId]).size).toBe(2)
    expect(workflows.started).toHaveLength(2)
    // Both rows landed under distinct zero-padded per-trigger keys; the
    // atomic counter sits at exactly 2 — no re-issued seq, none skipped.
    expect(await store.get(webhookDeliveryKey('wh_001', 1))).not.toBeNull()
    expect(await store.get(webhookDeliveryKey('wh_001', 2))).not.toBeNull()
    expect(await store.get(webhookDeliveryCounterKey('wh_001'))).toBe(2)
  })

  it('two concurrent deliveries with the same event id start exactly one run; the loser replays (R17〔2026-12-30 补 · 安全审查〕)', async () => {
    const { service, workflows, store } = rig()
    const created = await createOk(service)
    const body = JSON.stringify({ topic: '周报' })
    const headers = signedHeaders(created.secret!, body, { eventId: 'evt-race' })
    const deliver = (): Promise<unknown> =>
      service.receive(
        'wh_001',
        new TextEncoder().encode(body),
        headers['x-infinia-signature'],
        headers['x-infinia-timestamp'],
        headers['x-infinia-event-id'],
        undefined,
      )
    const [left, right] = await Promise.all([deliver(), deliver()])
    const winner = (left as { replayed?: boolean }).replayed === undefined ? left : right
    const loser = winner === left ? right : left
    // Exactly one run started; the other request answers the same idempotent
    // replay a sequential repeat would get.
    expect(winner).toMatchObject({ runId: expect.any(String) })
    expect((winner as { replayed?: boolean }).replayed).toBeUndefined()
    expect(loser).toEqual({ runId: (winner as { runId: string }).runId, replayed: true })
    expect(workflows.started).toHaveLength(1)
    // Exactly one accepted ledger row: the winner's (R18); the deduped loser
    // writes none, so the delivery-seq counter advanced by exactly 1.
    const rows = await service.listDeliveries('wh_001')
    expect(rows.items).toHaveLength(1)
    expect(rows.items[0]).toMatchObject({ status: 'accepted', runId: (winner as { runId: string }).runId })
    expect(await store.get(webhookDeliveryCounterKey('wh_001'))).toBe(1)
    // The atomic (webhookId, eventId) claim holds the winner's run.
    const claim = decodeStoredWebhookEventClaim(await store.get(webhookEventClaimKey('wh_001', 'evt-race')))
    expect(claim).toMatchObject({
      webhookId: 'wh_001',
      eventId: 'evt-race',
      runId: (winner as { runId: string }).runId,
    })
  })

  it('a failed winner releases the claim: both concurrent deliveries get the coded error, each one rejected row, a retransmission starts the run', async () => {
    const { service, workflows, store } = rig()
    const created = await createOk(service)
    const body = JSON.stringify({})
    const headers = signedHeaders(created.secret!, body, { eventId: 'evt-fail' })
    const deliver = (): Promise<unknown> =>
      service.receive(
        'wh_001',
        new TextEncoder().encode(body),
        headers['x-infinia-signature'],
        headers['x-infinia-timestamp'],
        headers['x-infinia-event-id'],
        undefined,
      )
    workflows.failNext = { code: 'BUDGET_EXHAUSTED', message: 'budget used up' }
    const outcomes = await Promise.allSettled([deliver(), deliver()])
    expect(
      outcomes.every(
        (outcome) => outcome.status === 'rejected' && (outcome.reason as { code: string }).code === 'BUDGET_EXHAUSTED',
      ),
    ).toBe(true)
    expect(workflows.started).toHaveLength(2)
    // Each inbound request recorded exactly one rejected row (R18).
    const rows = await service.listDeliveries('wh_001')
    expect(rows.items).toHaveLength(2)
    expect(rows.items.every((row) => row.status === 'rejected' && row.reason === 'BUDGET_EXHAUSTED')).toBe(true)
    // The claim was released, so the same event id may be delivered again.
    expect(await store.get(webhookEventClaimKey('wh_001', 'evt-fail'))).toBeNull()
    workflows.failNext = null
    await expect(deliver()).resolves.toMatchObject({ runId: 'r_1' })
    expect(await service.listDeliveries('wh_001').then((page) => page.items)).toHaveLength(3)
  })

  it('a loser whose winner stays unresolved past the poll bound answers RATE_LIMITED with a rejected row (R17〔2026-12-30 补〕)', async () => {
    // A held start keeps the winner's claim unresolved while the loser polls
    // (the instant delay drains the poll bound without real timers).
    const heldRelease: { release: (() => void) | null } = { release: null }
    const held: WebhookWorkflowPort = {
      exists: async () => true,
      startRunForTrigger: (request) =>
        new Promise<Run>((resolve) => {
          heldRelease.release = () => resolve(runShape('r_held', request.workflowId, request.trigger))
        }),
    }
    const { store, service } = rig({ workflows: held, delay: async () => undefined })
    const created = await createOk(service)
    const body = JSON.stringify({})
    const headers = signedHeaders(created.secret!, body, { eventId: 'evt-held' })
    const deliver = (): Promise<unknown> =>
      service.receive(
        'wh_001',
        new TextEncoder().encode(body),
        headers['x-infinia-signature'],
        headers['x-infinia-timestamp'],
        headers['x-infinia-event-id'],
        undefined,
      )
    const winner = deliver()
    // Let the winner take the claim and park inside the held start.
    await new Promise((resolve) => setTimeout(resolve, 10))
    await expect(deliver()).rejects.toMatchObject({ code: 'RATE_LIMITED' })
    if (heldRelease.release === null) throw new Error('the held start must have been reached')
    heldRelease.release()
    await expect(winner).resolves.toMatchObject({ runId: 'r_held' })
    // Each request wrote exactly one row: the winner's accepted one and the
    // loser's rejected one (the ledger lists newest first — the loser's row
    // landed while the winner was still held).
    const rows = await service.listDeliveries('wh_001')
    expect(rows.items).toHaveLength(2)
    expect(rows.items[0]).toMatchObject({ status: 'accepted', runId: 'r_held' })
    expect(rows.items[1]).toMatchObject({ status: 'rejected', reason: 'RATE_LIMITED' })
    expect(decodeStoredWebhookEventClaim(await store.get(webhookEventClaimKey('wh_001', 'evt-held')))?.runId).toBe(
      'r_held',
    )
  })

  it('past the per-trigger window budget, a fresh delivery answers RATE_LIMITED with a rejected row (R17〔2026-12-29 补〕)', async () => {
    const { service, workflows, clock } = rig()
    const created = await createOk(service)
    const body = JSON.stringify({ topic: '周报' })
    for (let index = 0; index < WEBHOOK_RATE_WINDOW_LIMIT; index += 1) {
      const headers = signedHeaders(created.secret!, body, { eventId: `evt-${index}` })
      await service.receive('wh_001', new TextEncoder().encode(body), headers['x-infinia-signature'], headers['x-infinia-timestamp'], headers['x-infinia-event-id'], undefined)
    }
    expect(workflows.started).toHaveLength(WEBHOOK_RATE_WINDOW_LIMIT)
    const over = signedHeaders(created.secret!, body, { eventId: 'evt-over' })
    await expect(
      service.receive('wh_001', new TextEncoder().encode(body), over['x-infinia-signature'], over['x-infinia-timestamp'], over['x-infinia-event-id'], undefined),
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' })
    expect(workflows.started).toHaveLength(WEBHOOK_RATE_WINDOW_LIMIT)
    const rows = await service.listDeliveries('wh_001')
    expect(rows.items[0]).toMatchObject({ status: 'rejected', reason: 'RATE_LIMITED' })
    // The next window admits again (the timestamp stays inside the skew window).
    clock.advance(61_000)
    const later = signedHeaders(created.secret!, body, { eventId: 'evt-later' })
    await expect(
      service.receive('wh_001', new TextEncoder().encode(body), later['x-infinia-signature'], later['x-infinia-timestamp'], later['x-infinia-event-id'], undefined),
    ).resolves.toMatchObject({ runId: `r_${WEBHOOK_RATE_WINDOW_LIMIT + 1}` })
  })

  it('an unknown or disabled trigger answers WEBHOOK_NOT_FOUND and writes no delivery row', async () => {
    const { service } = rig()
    await expect(
      service.receive('wh_missing', new TextEncoder().encode('{}'), undefined, undefined, undefined, undefined),
    ).rejects.toMatchObject({ code: 'WEBHOOK_NOT_FOUND' })
    await createOk(service)
    await service.updateWebhook('wh_001', { name: 'x', workflowId: 'w_1', enabled: false })
    await expect(
      service.receive('wh_001', new TextEncoder().encode('{}'), undefined, undefined, undefined, undefined),
    ).rejects.toMatchObject({ code: 'WEBHOOK_NOT_FOUND' })
    const rows = await service.listDeliveries('wh_001')
    expect(rows.items).toHaveLength(0)
  })

  it('a body that is not a JSON object answers INVALID_BODY with a rejected row', async () => {
    const { service } = rig()
    const created = await createOk(service)
    const headersFor = (raw: string, eventId: string) => signedHeaders(created.secret!, raw, { eventId })
    const first = headersFor('[1,2]', 'evt-1')
    await expect(
      service.receive('wh_001', new TextEncoder().encode('[1,2]'), first['x-infinia-signature'], first['x-infinia-timestamp'], first['x-infinia-event-id'], undefined),
    ).rejects.toMatchObject({ code: 'INVALID_BODY' })
    const second = headersFor('not json', 'evt-2')
    await expect(
      service.receive('wh_001', new TextEncoder().encode('not json'), second['x-infinia-signature'], second['x-infinia-timestamp'], second['x-infinia-event-id'], undefined),
    ).rejects.toMatchObject({ code: 'INVALID_BODY' })
    const rows = await service.listDeliveries('wh_001')
    expect(rows.items).toHaveLength(2)
    expect(rows.items.every((row) => row.status === 'rejected' && row.reason === 'INVALID_BODY')).toBe(true)
  })

  it('a body over 64 KiB answers INVALID_BODY with a rejected row', async () => {
    const { service } = rig()
    const created = await createOk(service)
    const big = JSON.stringify({ blob: 'x'.repeat(64 * 1024) })
    const bigHeaders = signedHeaders(created.secret!, big, { eventId: 'evt-big' })
    await expect(
      service.receive('wh_001', new TextEncoder().encode(big), bigHeaders['x-infinia-signature'], bigHeaders['x-infinia-timestamp'], bigHeaders['x-infinia-event-id'], undefined),
    ).rejects.toMatchObject({ code: 'INVALID_BODY' })
    // Exactly 64 KiB of JSON object is accepted.
    const edge = JSON.stringify({ pad: 'y'.repeat(64 * 1024 - 10) })
    expect(new TextEncoder().encode(edge).byteLength).toBe(64 * 1024)
    const edgeHeaders = signedHeaders(created.secret!, edge, { eventId: 'evt-edge' })
    await expect(
      service.receive('wh_001', new TextEncoder().encode(edge), edgeHeaders['x-infinia-signature'], edgeHeaders['x-infinia-timestamp'], edgeHeaders['x-infinia-event-id'], undefined),
    ).resolves.toMatchObject({ runId: 'r_1' })
  })

  it('a deleted workflow answers WORKFLOW_NOT_FOUND with a rejected row', async () => {
    const { service, workflows } = rig()
    const created = await createOk(service)
    workflows.existsSet.delete('w_1')
    const body = JSON.stringify({})
    const headers = signedHeaders(created.secret!, body)
    await expect(
      service.receive('wh_001', new TextEncoder().encode(body), headers['x-infinia-signature'], headers['x-infinia-timestamp'], headers['x-infinia-event-id'], undefined),
    ).rejects.toMatchObject({ code: 'WORKFLOW_NOT_FOUND' })
    const rows = await service.listDeliveries('wh_001')
    expect(rows.items[0]).toMatchObject({ status: 'rejected', reason: 'WORKFLOW_NOT_FOUND' })
  })

  it('a runner-rejected start writes its rejected row and rethrows the coded error', async () => {
    const { service, workflows } = rig()
    const created = await createOk(service)
    const body = JSON.stringify({})
    const headers = (eventId: string) => signedHeaders(created.secret!, body, { eventId })
    workflows.failNext = { code: 'BUDGET_EXHAUSTED', message: 'budget used up' }
    const budget = headers('evt-budget')
    await expect(
      service.receive('wh_001', new TextEncoder().encode(body), budget['x-infinia-signature'], budget['x-infinia-timestamp'], budget['x-infinia-event-id'], undefined),
    ).rejects.toMatchObject({ code: 'BUDGET_EXHAUSTED' })
    workflows.failNext = { code: 'UNPROCESSABLE_WORKFLOW_INVALID', message: 'input invalid' }
    const invalid = headers('evt-invalid')
    await expect(
      service.receive('wh_001', new TextEncoder().encode(body), invalid['x-infinia-signature'], invalid['x-infinia-timestamp'], invalid['x-infinia-event-id'], undefined),
    ).rejects.toMatchObject({ code: 'UNPROCESSABLE_WORKFLOW_INVALID' })
    const rows = await service.listDeliveries('wh_001')
    expect(rows.items.map((row) => row.reason)).toEqual(['UNPROCESSABLE_WORKFLOW_INVALID', 'BUDGET_EXHAUSTED'])
    expect(rows.items.every((row) => row.status === 'rejected')).toBe(true)
  })

  it('the delivered run inherits the trigger sandbox', async () => {
    const { service, workflows } = rig()
    const created = await createOk(service, { sandbox: 'full-access' })
    const body = JSON.stringify({})
    const headers = signedHeaders(created.secret!, body)
    await service.receive('wh_001', new TextEncoder().encode(body), headers['x-infinia-signature'], headers['x-infinia-timestamp'], headers['x-infinia-event-id'], undefined)
    expect(workflows.started[0]?.sandbox).toBe('full-access')
  })
})
