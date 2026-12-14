import { describe, expect, it } from 'vitest'

import { createApi } from './index.js'
import { apiContext, envelopeError, jsonResponse } from './test-support.js'

// Provider/model routes: R23 write-only apiKey (body carries it, response has
// hasApiKey), R24 test-ok-even-on-failure, E20 upstream sync failure.

const PROVIDER = {
  id: 'p_1',
  providerType: 'openai-compatible',
  name: '本地网关',
  baseUrl: 'http://127.0.0.1:8000/v1',
  hasApiKey: false,
}

const MODEL = {
  id: 'gpt-x',
  providerId: 'p_1',
  label: 'GPT X',
  contextWindow: 128000,
  maxOutput: 16384,
}

function withApi(handler: Parameters<typeof apiContext>[0]) {
  const { ctx, requests } = apiContext(handler)
  return {
    requests,
    api: createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token }),
  }
}

describe('providers api', () => {
  it('lists providers and models with pagination', async () => {
    const { api, requests } = withApi((request) =>
      request.url.pathname.endsWith('/models')
        ? jsonResponse(200, { items: [MODEL], nextCursor: null })
        : jsonResponse(200, { items: [PROVIDER], nextCursor: 'c2' }),
    )
    const providers = await api.providers.listProviders({ cursor: 'c1', limit: 20 })
    expect(providers.items[0]!.id).toBe('p_1')
    expect(requests[0]!.url.searchParams.get('cursor')).toBe('c1')
    const models = await api.providers.listModels({ limit: 50 })
    expect(models.items[0]!.contextWindow).toBe(128000)
    expect(requests[1]!.url.pathname).toBe('/api/v1/models')
  })

  it('creates a provider, carrying apiKey only in the request (R23)', async () => {
    const { api, requests } = withApi((request) =>
      request.method === 'POST'
        ? jsonResponse(201, { ...PROVIDER, hasApiKey: true })
        : jsonResponse(200, PROVIDER),
    )
    const created = await api.providers.createProvider({
      providerType: 'openai-compatible',
      name: '本地网关',
      baseUrl: 'http://127.0.0.1:8000/v1',
      apiKey: 'sk-secret',
    })
    expect(created.hasApiKey).toBe(true)
    expect(created).not.toHaveProperty('apiKey')
    const body = JSON.parse(requests[0]!.bodyText!) as { apiKey?: string }
    expect(body.apiKey).toBe('sk-secret')
  })

  it('patches and deletes a provider', async () => {
    const { api, requests } = withApi((request) =>
      request.method === 'DELETE'
        ? new Response(null, { status: 204 })
        : jsonResponse(200, { ...PROVIDER, name: '新名字' }),
    )
    const patched = await api.providers.updateProvider('p_1', { name: '新名字' })
    expect(patched.name).toBe('新名字')
    await expect(api.providers.deleteProvider('p_1')).resolves.toBeUndefined()
    expect(requests[1]!.method).toBe('DELETE')
  })

  it('tests a provider with ok=false still answering 200 (R24)', async () => {
    const { api } = withApi(() =>
      jsonResponse(200, {
        ok: false,
        error: { code: 'UPSTREAM_PROVIDER_FAILED', message: 'unreachable' },
      }),
    )
    const result = await api.providers.testProvider('p_1')
    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('UPSTREAM_PROVIDER_FAILED')
  })

  it('reports PROVIDER_NOT_FOUND and lists per-provider models', async () => {
    const { api, requests } = withApi((request) =>
      request.url.pathname.endsWith('/p_missing/models')
        ? envelopeError(404, 'PROVIDER_NOT_FOUND', 'no such provider')
        : jsonResponse(200, { items: [MODEL], nextCursor: null }),
    )
    const models = await api.providers.listProviderModels('p_1', { limit: 10 })
    expect(models.items).toHaveLength(1)
    await expect(api.providers.listProviderModels('p_missing')).rejects.toMatchObject({
      status: 404,
      code: 'PROVIDER_NOT_FOUND',
    })
    expect(requests[0]!.url.pathname).toBe('/api/v1/providers/p_1/models')
  })

  it('reports UPSTREAM_PROVIDER_FAILED when a model sync hits a dead upstream (E20)', async () => {
    const { api } = withApi(() =>
      envelopeError(502, 'UPSTREAM_PROVIDER_FAILED', 'endpoint unreachable'),
    )
    await expect(api.providers.syncProviderModels('p_1')).rejects.toMatchObject({
      status: 502,
      code: 'UPSTREAM_PROVIDER_FAILED',
    })
  })

  it('previews the sync without a body and parses the three-section diff (R49〔2026-12-05 补, card C9〕)', async () => {
    const { api, requests } = withApi((request) =>
      request.url.pathname === '/api/v1/providers/p_1/models/sync/preview'
        ? jsonResponse(200, {
            added: [{ ...MODEL, id: 'm-new', label: 'New' }],
            missing: [MODEL],
            unchanged: ['m-kept'],
          })
        : jsonResponse(404, { error: { code: 'PROVIDER_NOT_FOUND', message: 'no such provider' } }),
    )
    const preview = await api.providers.previewProviderModelsSync('p_1')
    expect(preview.added[0]?.id).toBe('m-new')
    expect(preview.missing.map((model) => model.id)).toEqual(['gpt-x'])
    expect(preview.unchanged).toEqual(['m-kept'])
    expect(requests[0]!.method).toBe('POST')
    expect(requests[0]!.url.pathname).toBe('/api/v1/providers/p_1/models/sync/preview')
    expect(requests[0]!.bodyText).toBeNull() // no body on the preview
    await expect(api.providers.previewProviderModelsSync('p_missing')).rejects.toMatchObject({
      status: 404,
      code: 'PROVIDER_NOT_FOUND',
    })
  })

  it('forwards the sync selection body and keeps the no-body default (R49〔2026-12-05 补〕)', async () => {
    const { api, requests } = withApi(() => jsonResponse(200, { items: [MODEL], nextCursor: null }))
    await api.providers.syncProviderModels('p_1', { add: ['m-new'], keep: ['gpt-x'] })
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({ add: ['m-new'], keep: ['gpt-x'] })
    await api.providers.syncProviderModels('p_1', { keep: ['gpt-x'] })
    expect(JSON.parse(requests[1]!.bodyText!)).toEqual({ keep: ['gpt-x'] })
    await api.providers.syncProviderModels('p_1')
    expect(requests[2]!.bodyText).toBeNull() // absent body = wholesale replace
  })

  it('passes per-model overrides through PATCH and parses models + effectiveModels back (R43〔2026-12-04 补〕)', async () => {
    const { api, requests } = withApi((request) =>
      jsonResponse(200, {
        ...PROVIDER,
        models: { 'm-x': { contextWindow: 400_000, reasoning: false } },
        effectiveModels: { 'm-x': { contextWindow: 400_000, maxOutput: 4_096, reasoning: false } },
      }),
    )
    const patched = await api.providers.updateProvider('p_1', {
      models: { 'm-x': { contextWindow: 400_000, reasoning: false } },
    })
    const body = JSON.parse(requests[0]!.bodyText!) as { models?: Record<string, unknown> }
    expect(body.models).toEqual({ 'm-x': { contextWindow: 400_000, reasoning: false } })
    expect(patched.models).toEqual({ 'm-x': { contextWindow: 400_000, reasoning: false } })
    expect(patched.effectiveModels).toEqual({ 'm-x': { contextWindow: 400_000, maxOutput: 4_096, reasoning: false } })
  })

  it('carries enabled/presetId/headers in request bodies and parses the view fields back (R48〔2026-12-04 补〕)', async () => {
    const { api, requests } = withApi((request) =>
      request.method === 'POST'
        ? jsonResponse(201, {
            ...PROVIDER,
            enabled: false,
            presetId: 'silicon',
            headerNames: ['X-Gateway-Token'],
          })
        : jsonResponse(200, { ...PROVIDER, enabled: true, presetId: null, headerNames: [] }),
    )
    const created = await api.providers.createProvider({
      providerType: 'openai-compatible',
      name: '本地网关',
      enabled: false,
      presetId: 'silicon',
      headers: { 'X-Gateway-Token': 'secret-value' },
    })
    const body = JSON.parse(requests[0]!.bodyText!) as {
      enabled?: boolean
      presetId?: unknown
      headers?: Record<string, string>
    }
    expect(body.enabled).toBe(false)
    expect(body.presetId).toBe('silicon')
    expect(body.headers).toEqual({ 'X-Gateway-Token': 'secret-value' })
    // The strict response parse keeps the view-only fields, never values.
    expect(created.enabled).toBe(false)
    expect(created.presetId).toBe('silicon')
    expect(created.headerNames).toEqual(['X-Gateway-Token'])
    expect(created).not.toHaveProperty('headers')

    const patched = await api.providers.updateProvider('p_1', { presetId: null, headers: {} })
    expect(patched.enabled).toBe(true)
    expect(patched.presetId).toBeNull()
    expect(patched.headerNames).toEqual([])
  })

  it('a response without the new fields (old server) still parses (R48〔2026-12-04 补〕)', async () => {
    const { api } = withApi(() => jsonResponse(200, { items: [PROVIDER], nextCursor: null }))
    const providers = await api.providers.listProviders()
    expect(providers.items[0]!.enabled).toBeUndefined()
    expect(providers.items[0]!.headerNames).toBeUndefined()
  })

  it('adds a custom model via POST …/models and parses the custom:true view (R51〔2026-12-05 补, card C12〕)', async () => {
    const { api, requests } = withApi((request) =>
      request.method === 'POST' && request.url.pathname === '/api/v1/providers/p_1/models'
        ? jsonResponse(201, {
            id: 'my-gw/model-x',
            providerId: 'p_1',
            label: 'X',
            contextWindow: 1000000,
            maxOutput: 32000,
            enabled: true,
            kind: 'chat',
            custom: true,
          })
        : jsonResponse(404, { error: { code: 'PROVIDER_NOT_FOUND', message: 'no such provider' } }),
    )
    const view = await api.providers.addProviderModel('p_1', {
      id: 'my-gw/model-x',
      kind: 'chat',
      displayName: 'X',
      contextWindow: 1000000,
      maxOutput: 32000,
    })
    expect(view.custom).toBe(true)
    expect(view.label).toBe('X')
    expect(requests[0]!.method).toBe('POST')
    expect(requests[0]!.url.pathname).toBe('/api/v1/providers/p_1/models')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({
      id: 'my-gw/model-x',
      kind: 'chat',
      displayName: 'X',
      contextWindow: 1000000,
      maxOutput: 32000,
    })
    await expect(api.providers.addProviderModel('p_missing', { id: 'm' })).rejects.toMatchObject({
      status: 404,
      code: 'PROVIDER_NOT_FOUND',
    })
  })

  it('maps the duplicate-model conflict to 409 MODEL_ALREADY_EXISTS (R51)', async () => {
    const { api } = withApi(() => envelopeError(409, 'MODEL_ALREADY_EXISTS', 'model already exists'))
    await expect(api.providers.addProviderModel('p_1', { id: 'gpt-x' })).rejects.toMatchObject({
      status: 409,
      code: 'MODEL_ALREADY_EXISTS',
    })
  })

  it('removes a custom model via DELETE …/models/:modelId (R51)', async () => {
    const { api, requests } = withApi((request) =>
      request.method === 'DELETE' ? new Response(null, { status: 204 }) : jsonResponse(200, PROVIDER),
    )
    await expect(api.providers.removeProviderModel('p_1', 'my-gw/model-x')).resolves.toBeUndefined()
    expect(requests[0]!.method).toBe('DELETE')
    expect(requests[0]!.url.pathname).toBe('/api/v1/providers/p_1/models/my-gw%2Fmodel-x')
    const { api: failing } = withApi(() => envelopeError(404, 'MODEL_NOT_FOUND', 'not a custom model'))
    await expect(failing.providers.removeProviderModel('p_1', 'gpt-x')).rejects.toMatchObject({
      status: 404,
      code: 'MODEL_NOT_FOUND',
    })
  })
})
