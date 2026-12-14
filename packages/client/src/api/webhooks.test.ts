import { describe, expect, it } from 'vitest'

import { createApi } from './index.js'
import { apiContext, envelopeError, jsonResponse } from './test-support.js'

// Webhook routes (S-11 R17/R18〔2026-12-14 补〕, card W2): CRUD with the
// create/rotate-only secret, the delivery ledger, and the coded errors.

const WEBHOOK = {
  id: 'wh_1',
  name: '入站钩子',
  workflowId: 'w_1',
  input: { topic: '周报' },
  enabled: true,
  secret: 'a'.repeat(64),
  publicUrl: 'https://example.test/api/v1/hooks/wh_1',
  createdAt: '2026-12-03T08:00:00Z',
}

const DELIVERIES = {
  items: [
    { id: 'd_2', at: '2026-12-03T10:00:00Z', status: 'rejected', reason: 'WEBHOOK_SIGNATURE_INVALID' },
    { id: 'd_1', at: '2026-12-03T09:00:00Z', status: 'accepted', runId: 'r_1' },
  ],
  nextCursor: null,
}

function withApi(handler: Parameters<typeof apiContext>[0]) {
  const { ctx, requests } = apiContext(handler)
  return {
    requests,
    api: createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token }),
  }
}

describe('webhooks api', () => {
  it('lists webhooks without the secret', async () => {
    const { api } = withApi(() => jsonResponse(200, { items: [{ ...WEBHOOK, secret: undefined }], nextCursor: null }))
    const list = await api.webhooks.list({ cursor: 'c1', limit: 10 })
    expect(list.items[0]!.publicUrl).toBe('https://example.test/api/v1/hooks/wh_1')
    expect(list.items[0]!.secret).toBeUndefined()
    expect(list.nextCursor).toBeNull()
  })

  it('creates a webhook and forwards the body; the answer carries the plaintext secret', async () => {
    const { api, requests } = withApi(() => jsonResponse(201, WEBHOOK))
    const create = { name: '入站钩子', workflowId: 'w_1', input: { topic: '周报' } }
    const created = await api.webhooks.create(create)
    expect(created.secret).toBe('a'.repeat(64))
    expect(created.enabled).toBe(true)
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual(create)
    expect(requests[0]!.url.pathname).toBe('/api/v1/webhooks')
  })

  it('reads, updates (whole replace), rotates and removes', async () => {
    const { api, requests } = withApi((request) => {
      if (request.method === 'PUT') return jsonResponse(200, { ...WEBHOOK, name: '改名', secret: undefined })
      if (request.method === 'POST') return jsonResponse(200, { ...WEBHOOK, secret: 'b'.repeat(64) })
      if (request.method === 'DELETE') return new Response(null, { status: 204 })
      return jsonResponse(200, { ...WEBHOOK, secret: undefined })
    })
    const fetched = await api.webhooks.get('wh_1')
    expect(fetched.secret).toBeUndefined()
    const updated = await api.webhooks.update('wh_1', { name: '改名', workflowId: 'w_1', enabled: false })
    expect(updated.name).toBe('改名')
    expect(JSON.parse(requests[1]!.bodyText!)).toEqual({ name: '改名', workflowId: 'w_1', enabled: false })
    expect(requests[1]!.method).toBe('PUT')
    const rotated = await api.webhooks.rotate('wh_1')
    expect(rotated.secret).toBe('b'.repeat(64))
    expect(requests[2]!.url.pathname).toBe('/api/v1/webhooks/wh_1/rotate')
    await expect(api.webhooks.remove('wh_1')).resolves.toBeUndefined()
    expect(requests[3]!.method).toBe('DELETE')
  })

  it('lists the delivery ledger with cursor and limit (S-11 R18)', async () => {
    const { api, requests } = withApi(() => jsonResponse(200, DELIVERIES))
    const page = await api.webhooks.deliveries('wh_1', { cursor: 'd_2', limit: 1 })
    expect(page.items[0]!.status).toBe('rejected')
    expect(page.items[0]!.reason).toBe('WEBHOOK_SIGNATURE_INVALID')
    expect(requests[0]!.url.pathname).toBe('/api/v1/webhooks/wh_1/deliveries')
    expect(requests[0]!.url.searchParams.get('cursor')).toBe('d_2')
    expect(requests[0]!.url.searchParams.get('limit')).toBe('1')
  })

  it('reports the coded errors of the route table', async () => {
    const { api } = withApi((request) =>
      request.url.pathname === '/api/v1/webhooks/wh_1/deliveries'
        ? envelopeError(404, 'WEBHOOK_NOT_FOUND', 'no such webhook')
        : envelopeError(400, 'INVALID_WORKFLOW_ID', 'no such workflow'),
    )
    await expect(api.webhooks.create({ name: 'x', workflowId: 'w_missing' })).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_WORKFLOW_ID',
    })
    await expect(api.webhooks.deliveries('wh_1')).rejects.toMatchObject({
      status: 404,
      code: 'WEBHOOK_NOT_FOUND',
    })
  })
})
