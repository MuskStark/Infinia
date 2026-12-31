import Fastify from 'fastify'

import { describe, expect, it } from 'vitest'

import type {
  CreateWebhookBody,
  DeliveryList,
  HookAccepted,
  UpdateWebhookBody,
  WebhookList,
  WebhookTrigger,
} from '@infinia/v2-protocol'

import { installErrorHandler } from '../errors.js'
import type { DeliveryPageQuery, PageQuery } from './helpers.js'
import { HOOK_RATE_POLICIES, registerWebhookRoutes } from './webhooks.js'
import type { WebhookRoutesDeps } from './webhooks.js'

/**
 * S-11 R17/R18 route contract (specs/http route-table rows 2026-12-14 +
 * 路由表补记, card W2): the CRUD surface answers `publicUrl` with the base
 * resolved per request, the delivery ledger parses `limit` 1–100, and the
 * unauthenticated inbound hook forwards the RAW body bytes and maps the
 * hook-specific codes (`WORKFLOW_NOT_FOUND` 409, oversized body → 400
 * INVALID_BODY).
 */

/** The S-15 resource the fake answers, with `publicUrl` built from the base it received. */
function resourceWith(base: string, withSecret = false): WebhookTrigger {
  const resource: WebhookTrigger = {
    id: 'wh_1',
    name: '入站钩子',
    workflowId: 'w_1',
    enabled: true,
    publicUrl: `${base}/api/v1/hooks/wh_1`,
    createdAt: '2026-12-03T08:00:00Z',
  }
  if (withSecret) resource.secret = 'a'.repeat(64)
  return resource
}

interface Recorded {
  /** The raw body bytes the hook route handed over. */
  rawBody: Uint8Array | null
  signature: string | undefined
  timestamp: string | undefined
  eventId: string | undefined
  event: string | undefined
  lastBody: unknown
  lastOrigin: string | undefined
}

function fakeDeps(recorded: Recorded, overrides: Partial<WebhookRoutesDeps> = {}): WebhookRoutesDeps {
  return {
    publicBase: async (origin) => origin ?? 'https://fallback.test',
    listWebhooks: async (_query: PageQuery, publicBase: string): Promise<WebhookList> => ({
      items: [resourceWith(publicBase)],
      nextCursor: null,
    }),
    createWebhook: async (body: CreateWebhookBody, base: string): Promise<WebhookTrigger> => {
      recorded.lastBody = body
      recorded.lastOrigin = base
      return resourceWith(base, true)
    },
    getWebhook: async (_id: string, base: string): Promise<WebhookTrigger> => {
      recorded.lastOrigin = base
      return resourceWith(base)
    },
    updateWebhook: async (_id: string, body: UpdateWebhookBody, base: string): Promise<WebhookTrigger> => {
      recorded.lastBody = body
      recorded.lastOrigin = base
      return resourceWith(base)
    },
    deleteWebhook: async () => undefined,
    rotateWebhook: async (_id: string, base: string): Promise<WebhookTrigger> => {
      recorded.lastOrigin = base
      return resourceWith(base, true)
    },
    listDeliveries: async (_id: string, query: DeliveryPageQuery): Promise<DeliveryList> => {
      const rows: DeliveryList['items'] = [
        { id: 'd_2', at: '2026-12-03T10:00:00Z', status: 'rejected', reason: 'WEBHOOK_SIGNATURE_INVALID' },
        { id: 'd_1', at: '2026-12-03T09:00:00Z', status: 'accepted', runId: 'r_hook' },
      ]
      return { items: rows.slice(0, query.limit ?? 20), nextCursor: null }
    },
    receive: async (id, rawBody, signature, timestamp, eventId, event): Promise<HookAccepted> => {
      recorded.rawBody = rawBody
      recorded.signature = signature
      recorded.timestamp = timestamp
      recorded.eventId = eventId
      recorded.event = event
      if (id === 'wh_missing') throw Object.assign(new Error('no trigger'), { code: 'WEBHOOK_NOT_FOUND' })
      if (signature === undefined) throw Object.assign(new Error('bad signature'), { code: 'WEBHOOK_SIGNATURE_INVALID' })
      if (id === 'wh_gone') throw Object.assign(new Error('workflow deleted'), { code: 'WORKFLOW_NOT_FOUND' })
      if (eventId === 'evt-replay') return { runId: 'r_hook', replayed: true }
      return { runId: 'r_hook' }
    },
    ...overrides,
  }
}

function appWith(deps: WebhookRoutesDeps): ReturnType<typeof Fastify> {
  const app = Fastify({ logger: false })
  installErrorHandler(app)
  registerWebhookRoutes(app, deps)
  return app
}

function seed(): Recorded {
  return {
    rawBody: null,
    signature: undefined,
    timestamp: undefined,
    eventId: undefined,
    event: undefined,
    lastBody: undefined,
    lastOrigin: undefined,
  }
}

describe('webhook routes (S-11 R17 CRUD)', () => {
  it('GET /api/v1/webhooks lists the triggers without secrets', async () => {
    const app = appWith(fakeDeps(seed()))
    const res = await app.inject({ method: 'GET', url: '/api/v1/webhooks' })
    expect(res.statusCode).toBe(200)
    const body = res.json() as WebhookList
    // `publicUrl` carries the request's base; `app.inject` defaults to localhost:80.
    expect(body.items[0]).toMatchObject({ id: 'wh_1', publicUrl: 'http://localhost:80/api/v1/hooks/wh_1' })
    expect(body.items[0]?.secret).toBeUndefined()
  })

  it('POST /api/v1/webhooks answers 201 with the plaintext secret and the resolved base', async () => {
    const recorded = seed()
    const app = appWith(fakeDeps(recorded))
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks',
      headers: { origin: 'https://origin.test' },
      payload: { name: '入站钩子', workflowId: 'w_1' },
    })
    expect(res.statusCode).toBe(201)
    expect((res.json() as WebhookTrigger).secret).toBe('a'.repeat(64))
    expect((res.json() as WebhookTrigger).publicUrl).toBe('https://origin.test/api/v1/hooks/wh_1')
    expect(recorded.lastOrigin).toBe('https://origin.test')
  })

  it('POST with a malformed body answers 400 INVALID_BODY', async () => {
    const app = appWith(fakeDeps(seed()))
    const res = await app.inject({ method: 'POST', url: '/api/v1/webhooks', payload: { workflowId: 'w_1' } })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toMatchObject({ error: { code: 'INVALID_BODY', details: { path: 'name' } } })  })

  it('GET /api/v1/webhooks/:id resolves publicUrl from the Origin, else the request host', async () => {
    const recorded = seed()
    const app = appWith(fakeDeps(recorded))
    const withOrigin = await app.inject({ method: 'GET', url: '/api/v1/webhooks/wh_1', headers: { origin: 'https://app.test' } })
    expect(withOrigin.statusCode).toBe(200)
    expect((withOrigin.json() as WebhookTrigger).publicUrl).toBe('https://app.test/api/v1/hooks/wh_1')
    // No Origin (desktop, CLI): the host the caller reached the server by.
    const withHost = await app.inject({ method: 'GET', url: '/api/v1/webhooks/wh_1', headers: { host: 'infinia.local:24180' } })
    expect((withHost.json() as WebhookTrigger).publicUrl).toBe('http://infinia.local:24180/api/v1/hooks/wh_1')
    // The list resolves the base per request too (a trigger created from a
    // request without Origin still lists with an absolute address).
    const listed = await app.inject({ method: 'GET', url: '/api/v1/webhooks', headers: { host: 'infinia.local:24180' } })
    expect((listed.json() as WebhookList).items[0]?.publicUrl).toBe('http://infinia.local:24180/api/v1/hooks/wh_1')
  })

  it('PUT /api/v1/webhooks/:id forwards the whole-replace body; DELETE answers 204', async () => {
    const recorded = seed()
    const app = appWith(fakeDeps(recorded))
    const put = await app.inject({
      method: 'PUT',
      url: '/api/v1/webhooks/wh_1',
      payload: { name: 'x', workflowId: 'w_1', enabled: false },
    })
    expect(put.statusCode).toBe(200)
    expect(recorded.lastBody).toEqual({ name: 'x', workflowId: 'w_1', enabled: false })
    const del = await app.inject({ method: 'DELETE', url: '/api/v1/webhooks/wh_1' })
    expect(del.statusCode).toBe(204)
  })

  it('POST /api/v1/webhooks/:id/rotate answers the new plaintext secret', async () => {
    const app = appWith(fakeDeps(seed()))
    const res = await app.inject({ method: 'POST', url: '/api/v1/webhooks/wh_1/rotate' })
    expect(res.statusCode).toBe(200)
    expect((res.json() as WebhookTrigger).secret).toBe('a'.repeat(64))
  })

  it('GET /api/v1/webhooks/:id/deliveries parses the limit (S-11 R18)', async () => {
    const app = appWith(fakeDeps(seed()))
    const limited = await app.inject({ method: 'GET', url: '/api/v1/webhooks/wh_1/deliveries?limit=1' })
    expect(limited.statusCode).toBe(200)
    expect((limited.json() as DeliveryList).items).toHaveLength(1)
    const malformed = await app.inject({ method: 'GET', url: '/api/v1/webhooks/wh_1/deliveries?limit=many' })
    expect(malformed.statusCode).toBe(400)
    expect(malformed.json()).toMatchObject({ error: { code: 'INVALID_QUERY' } })
  })
})

describe('inbound hook POST /api/v1/hooks/:id (S-11 R17 入站)', () => {
  it('202 with the run id; the exact raw body bytes and signing headers reach the service', async () => {
    const recorded = seed()
    const app = appWith(fakeDeps(recorded))
    const payload = JSON.stringify({ topic: '周报' })
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/hooks/wh_1',
      headers: {
        'x-infinia-signature': 'a'.repeat(64),
        'x-infinia-timestamp': '2026-12-03T08:00:00Z',
        'x-infinia-event-id': 'evt-1',
        'x-infinia-event': 'deploy.finished',
      },
      payload,
    })
    expect(res.statusCode).toBe(202)
    expect(res.json()).toEqual({ runId: 'r_hook' })
    expect(new TextDecoder().decode(recorded.rawBody!)).toBe(payload)
    expect(recorded.signature).toBe('a'.repeat(64))
    expect(recorded.timestamp).toBe('2026-12-03T08:00:00Z')
    expect(recorded.eventId).toBe('evt-1')
    expect(recorded.event).toBe('deploy.finished')
  })

  it('a repeat event id answers 200 {runId, replayed:true} (S-11 R17〔2026-12-29 补〕)', async () => {
    const app = appWith(fakeDeps(seed()))
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/hooks/wh_1',
      headers: { 'x-infinia-signature': 'a'.repeat(64), 'x-infinia-event-id': 'evt-replay' },
      payload: '{}',
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ runId: 'r_hook', replayed: true })
  })

  it('coded service errors keep their statuses: 404 unknown, 401 signature, 409 deleted workflow', async () => {
    const app = appWith(fakeDeps(seed()))
    const missing = await app.inject({ method: 'POST', url: '/api/v1/hooks/wh_missing' })
    expect(missing.statusCode).toBe(404)
    expect(missing.json()).toMatchObject({ error: { code: 'WEBHOOK_NOT_FOUND' } })
    const unsigned = await app.inject({ method: 'POST', url: '/api/v1/hooks/wh_1', payload: '{}' })
    expect(unsigned.statusCode).toBe(401)
    expect(unsigned.json()).toMatchObject({ error: { code: 'WEBHOOK_SIGNATURE_INVALID' } })
    // The hook row answers 409 for a deleted workflow (distinct from the trigger's 404).
    const gone = await app.inject({
      method: 'POST',
      url: '/api/v1/hooks/wh_gone',
      headers: { 'x-infinia-signature': 'a'.repeat(64) },
      payload: '{}',
    })
    expect(gone.statusCode).toBe(409)
    expect(gone.json()).toMatchObject({ error: { code: 'WORKFLOW_NOT_FOUND' } })
  })

  it('a body beyond the 64 KiB cap answers 400 INVALID_BODY (the route-table code)', async () => {
    const app = appWith(fakeDeps(seed()))
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/hooks/wh_1',
      headers: { 'x-infinia-signature': 'a'.repeat(64) },
      payload: 'x'.repeat(70 * 1024),
    })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toMatchObject({ error: { code: 'INVALID_BODY' } })
  })

  it('text/plain bodies reach the service as raw bytes and answer through the same codes', async () => {
    const recorded = seed()
    const app = appWith(fakeDeps(recorded))
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/hooks/wh_1',
      headers: { 'content-type': 'text/plain', 'x-infinia-signature': 'a'.repeat(64) },
      payload: 'not json',
    })
    // The fake accepts the delivery; the point is the raw bytes arrived.
    expect(res.statusCode).toBe(202)
    expect(new TextDecoder().decode(recorded.rawBody!)).toBe('not json')
  })

  it('past the per-source fixed window, the hook answers 429 RATE_LIMITED with Retry-After (S-11 R17〔2026-12-29 补〕)', async () => {
    const app = appWith(fakeDeps(seed()))
    const headers = { 'x-infinia-signature': 'a'.repeat(64), 'x-infinia-timestamp': '2026-12-03T08:00:00Z' }
    let last = null
    for (let index = 0; index < (HOOK_RATE_POLICIES.hook?.limit ?? 0) + 1; index += 1) {
      last = await app.inject({ method: 'POST', url: '/api/v1/hooks/wh_1', headers, payload: '{}' })
    }
    expect(last!.statusCode).toBe(429)
    expect(last!.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } })
    expect(Number(last!.headers['retry-after'])).toBeGreaterThan(0)
  })
})
