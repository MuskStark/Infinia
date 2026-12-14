import Fastify from 'fastify'

import { describe, expect, it } from 'vitest'

import type { Model, ModelSyncPreview, Provider, TestResult } from '@infinia/v2-protocol'

import { installErrorHandler } from '../errors.js'
import { registerProviderRoutes } from './providers.js'
import type { ProviderRoutesDeps } from './providers.js'

/**
 * S-15 route contract for the provider domain: one positive example per route
 * (8 提供商 routes plus the 启动域 setup probe and the R49 sync preview) and
 * the error mappings the route table names — INVALID_BODY (400),
 * PROVIDER_NOT_FOUND (404), UPSTREAM_PROVIDER_FAILED (502, E20) and the R24
 * rule that `test` stays 200 with `ok:false`.
 */

interface FakeState {
  providers: Provider[]
  models: Model[]
  failSyncWith: { code: string; message: string } | null
  created: unknown[]
  hasDefaultModel: boolean
  /** R49: bodies the sync route handed to the service, in order. */
  syncBodies: unknown[]
  /** R50〔2026-12-05 补〕: bodies the test route handed to the service. */
  testBodies: unknown[]
  /** R51〔2026-12-05 补, card C12〕: bodies the add-model route handed over. */
  addModelBodies: unknown[]
  /** R51: removed model ids, in order. */
  removedModels: Array<{ providerId: string; modelId: string }>
}

function fakeDeps(state: FakeState): ProviderRoutesDeps {
  const notFound = (id: string): Error =>
    Object.assign(new Error(`provider '${id}' does not exist`), { code: 'PROVIDER_NOT_FOUND' })
  return {
    isConfigured: async () => ({
      hasProvider: state.providers.some((provider) => provider.hasApiKey),
      hasDefaultModel: state.hasDefaultModel,
    }),
    list: async (query) => {
      const start = query.cursor === undefined ? 0 : state.providers.findIndex((p) => p.id === query.cursor) + 1
      const items = state.providers.slice(start, start + query.limit)
      const last = items[items.length - 1]
      return { items, nextCursor: start + query.limit < state.providers.length && last !== undefined ? last.id : null }
    },
    create: async (body) => {
      state.created.push(body)
      const provider: Provider = {
        id: `p_${state.providers.length + 1}`,
        providerType: (body as { providerType?: Provider['providerType'] }).providerType ?? 'openai-compatible',
        name: 'Created',
        hasApiKey: true,
      }
      state.providers.push(provider)
      return provider
    },
    update: async (id, body) => {
      const found = state.providers.find((p) => p.id === id)
      if (found === undefined) throw notFound(id)
      const models = (body as { models?: Provider['models'] }).models
      return {
        ...found,
        ...(typeof (body as { name?: unknown }).name === 'string' ? { name: (body as { name: string }).name } : {}),
        ...(models !== undefined ? { models } : {}),
      }
    },
    remove: async (id) => {
      const index = state.providers.findIndex((p) => p.id === id)
      if (index === -1) throw notFound(id)
      state.providers.splice(index, 1)
    },
    test: async (id, body) => {
      state.testBodies.push(body)
      if (state.providers.every((p) => p.id !== id)) throw notFound(id)
      const result: TestResult =
        typeof (body as { modelId?: unknown } | undefined)?.modelId === 'string'
          ? { ok: true, latencyMs: 5, modelId: (body as { modelId: string }).modelId }
          : { ok: true, latencyMs: 3 }
      return result
    },
    models: async (id) => {
      if (state.providers.every((p) => p.id !== id)) throw notFound(id)
      return { items: state.models.filter((m) => m.providerId === id), nextCursor: null }
    },
    syncModels: async (id, body) => {
      state.syncBodies.push(body)
      if (state.failSyncWith !== null) {
        throw Object.assign(new Error(state.failSyncWith.message), { code: state.failSyncWith.code })
      }
      if (state.providers.every((p) => p.id !== id)) throw notFound(id)
      return { items: state.models.filter((m) => m.providerId === id), nextCursor: null }
    },
    previewModels: async (id) => {
      if (state.failSyncWith !== null) {
        throw Object.assign(new Error(state.failSyncWith.message), { code: state.failSyncWith.code })
      }
      if (state.providers.every((p) => p.id !== id)) throw notFound(id)
      const preview: ModelSyncPreview = {
        added: state.models.filter((m) => m.providerId !== id),
        missing: state.models.filter((m) => m.providerId === id),
        unchanged: ['kept-model'],
      }
      return preview
    },
    listAllModels: async () => ({ items: state.models, nextCursor: null }),
    // R51〔2026-12-05 补, card C12〕: the fake service answers with the custom
    // view, or maps the coded domain errors like the real one does.
    addModel: async (id, body) => {
      state.addModelBodies.push(body)
      if (state.providers.every((p) => p.id !== id)) throw notFound(id)
      const { id: modelId, ...override } = body as { id: string } & Record<string, unknown>
      if (state.models.some((m) => m.providerId === id && m.id === modelId)) {
        throw Object.assign(new Error(`model '${modelId}' already exists`), { code: 'MODEL_ALREADY_EXISTS' })
      }
      const view: Model = {
        id: modelId,
        providerId: id,
        label: (override.displayName as string | undefined) ?? modelId,
        contextWindow: (override.contextWindow as number | undefined) ?? 32768,
        maxOutput: (override.maxOutput as number | undefined) ?? 4096,
        enabled: true,
        kind: (override.kind as Model['kind'] | undefined) ?? 'chat',
        custom: true,
      }
      state.models.push(view)
      return view
    },
    removeModel: async (id, modelId) => {
      state.removedModels.push({ providerId: id, modelId })
      if (state.providers.every((p) => p.id !== id)) throw notFound(id)
      const index = state.models.findIndex((m) => m.providerId === id && m.id === modelId)
      if (index === -1 || state.models[index]?.custom !== true) {
        throw Object.assign(new Error(`model '${modelId}' is not custom`), { code: 'MODEL_NOT_FOUND' })
      }
      state.models.splice(index, 1)
    },
  }
}

function appWith(state: FakeState): ReturnType<typeof Fastify> {
  const app = Fastify({ logger: false })
  installErrorHandler(app)
  registerProviderRoutes(app, fakeDeps(state))
  return app
}

function seedState(): FakeState {
  return {
    providers: [
      { id: 'p_1', providerType: 'openai-compatible', name: 'Main', baseUrl: 'https://api.example.com/v1', hasApiKey: true },
      { id: 'p_2', providerType: 'anthropic', name: 'Second', hasApiKey: false },
    ],
    models: [
      { id: 'gpt-4o', providerId: 'p_1', label: 'gpt-4o', contextWindow: 128000, maxOutput: 16384 },
      { id: 'claude-sonnet-4-5', providerId: 'p_2', label: 'claude-sonnet-4-5', contextWindow: 200000, maxOutput: 64000 },
    ],
    failSyncWith: null,
    created: [],
    hasDefaultModel: true,
    syncBodies: [],
    testBodies: [],
    addModelBodies: [],
    removedModels: [],
  }
}

describe('provider routes (S-15 提供商 8 条 + 启动域 setup/status)', () => {
  it('GET /api/v1/setup/status answers needsSetup=false once a keyed provider and a default model exist', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'GET', url: '/api/v1/setup/status' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ needsSetup: false })
  })

  it('GET /api/v1/setup/status answers needsSetup=true when the default model is unset', async () => {
    const state = seedState()
    state.hasDefaultModel = false
    const app = appWith(state)
    const res = await app.inject({ method: 'GET', url: '/api/v1/setup/status' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ needsSetup: true })
  })

  it('GET /api/v1/setup/status answers needsSetup=true when no provider holds a key (R23)', async () => {
    const state = seedState()
    state.providers = state.providers.map((provider) => ({ ...provider, hasApiKey: false }))
    const app = appWith(state)
    const res = await app.inject({ method: 'GET', url: '/api/v1/setup/status' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ needsSetup: true })
  })

  it('GET /api/v1/providers lists with paging', async () => {
    const app = appWith(seedState())
    const first = await app.inject({ method: 'GET', url: '/api/v1/providers?limit=1' })
    expect(first.statusCode).toBe(200)
    expect(first.json().items.map((p: Provider) => p.id)).toEqual(['p_1'])
    expect(first.json().items[0].hasApiKey).toBe(true)
    const second = await app.inject({ method: 'GET', url: `/api/v1/providers?limit=1&cursor=${first.json().nextCursor}` })
    expect(second.json().items.map((p: Provider) => p.id)).toEqual(['p_2'])
    expect(second.json().nextCursor).toBeNull()
  })

  it('POST /api/v1/providers creates (201) and rejects an unknown field (400 INVALID_BODY)', async () => {
    const state = seedState()
    const app = appWith(state)
    const ok = await app.inject({ method: 'POST', url: '/api/v1/providers', payload: { providerType: 'gemini', name: 'G', apiKey: 'k' } })
    expect(ok.statusCode).toBe(201)
    expect(ok.json()).toMatchObject({ id: 'p_3', providerType: 'gemini', hasApiKey: true })
    expect(state.created[0]).toEqual({ providerType: 'gemini', name: 'G', apiKey: 'k' })
    const bad = await app.inject({ method: 'POST', url: '/api/v1/providers', payload: { providerType: 'gemini', name: 'G', nope: 1 } })
    expect(bad.statusCode).toBe(400)
    expect(bad.json().error.code).toBe('INVALID_BODY')
    expect(bad.json().error.details).toEqual({ path: 'nope' })
  })

  it('PATCH /api/v1/providers/:id updates; unknown id → 404 PROVIDER_NOT_FOUND', async () => {
    const app = appWith(seedState())
    const ok = await app.inject({ method: 'PATCH', url: '/api/v1/providers/p_1', payload: { name: 'Renamed' } })
    expect(ok.statusCode).toBe(200)
    expect(ok.json().name).toBe('Renamed')
    const missing = await app.inject({ method: 'PATCH', url: '/api/v1/providers/p_x', payload: { name: 'R' } })
    expect(missing.statusCode).toBe(404)
    expect(missing.json().error.code).toBe('PROVIDER_NOT_FOUND')
  })

  it('DELETE /api/v1/providers/:id removes (204); unknown id → 404', async () => {
    const state = seedState()
    const app = appWith(state)
    const ok = await app.inject({ method: 'DELETE', url: '/api/v1/providers/p_2' })
    expect(ok.statusCode).toBe(204)
    expect(state.providers.map((p) => p.id)).toEqual(['p_1'])
    const missing = await app.inject({ method: 'DELETE', url: '/api/v1/providers/p_2' })
    expect(missing.statusCode).toBe(404)
    expect(missing.json().error.code).toBe('PROVIDER_NOT_FOUND')
  })

  it('POST /api/v1/providers/:id/test answers 200 with ok (R24) and 404 when unknown', async () => {
    const app = appWith(seedState())
    const ok = await app.inject({ method: 'POST', url: '/api/v1/providers/p_1/test' })
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toEqual({ ok: true, latencyMs: 3 })
    const missing = await app.inject({ method: 'POST', url: '/api/v1/providers/p_x/test' })
    expect(missing.statusCode).toBe(404)
    expect(missing.json().error.code).toBe('PROVIDER_NOT_FOUND')
  })

  it('POST …/test forwards a {modelId} body and echoes modelId (R50/E56)', async () => {
    const state = seedState()
    const app = appWith(state)
    const ok = await app.inject({ method: 'POST', url: '/api/v1/providers/p_1/test', payload: { modelId: 'vendor-chat' } })
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toEqual({ ok: true, latencyMs: 5, modelId: 'vendor-chat' })
    // The absent-body call reaches the service as undefined (byte-identical R24).
    await app.inject({ method: 'POST', url: '/api/v1/providers/p_1/test' })
    expect(state.testBodies).toEqual([{ modelId: 'vendor-chat' }, undefined])
  })

  it('POST …/test rejects a malformed body (R50/E57)', async () => {
    const app = appWith(seedState())
    const badType = await app.inject({ method: 'POST', url: '/api/v1/providers/p_1/test', payload: { modelId: 42 } })
    expect(badType.statusCode).toBe(400)
    expect(badType.json().error.code).toBe('INVALID_BODY')
    expect(badType.json().error.details.path).toBe('modelId')
    const unknownField = await app.inject({ method: 'POST', url: '/api/v1/providers/p_1/test', payload: { modelId: 'm', surprise: 1 } })
    expect(unknownField.statusCode).toBe(400)
    expect(unknownField.json().error.details.path).toBe('surprise')
  })

  it('GET /api/v1/providers/:id/models lists that provider models; unknown id → 404', async () => {
    const app = appWith(seedState())
    const ok = await app.inject({ method: 'GET', url: '/api/v1/providers/p_1/models' })
    expect(ok.statusCode).toBe(200)
    expect(ok.json().items.map((m: Model) => m.id)).toEqual(['gpt-4o'])
    expect(ok.json().nextCursor).toBeNull()
    const missing = await app.inject({ method: 'GET', url: '/api/v1/providers/p_x/models' })
    expect(missing.statusCode).toBe(404)
  })

  it('POST /api/v1/providers/:id/models/sync syncs; upstream failure → 502 UPSTREAM_PROVIDER_FAILED (E20)', async () => {
    const okApp = appWith(seedState())
    const ok = await okApp.inject({ method: 'POST', url: '/api/v1/providers/p_1/models/sync' })
    expect(ok.statusCode).toBe(200)
    expect(ok.json().items.map((m: Model) => m.id)).toEqual(['gpt-4o'])

    const state = seedState()
    state.failSyncWith = { code: 'UPSTREAM_PROVIDER_FAILED', message: 'model listing failed: endpoint unreachable' }
    const failing = appWith(state)
    const bad = await failing.inject({ method: 'POST', url: '/api/v1/providers/p_1/models/sync' })
    expect(bad.statusCode).toBe(502)
    expect(bad.json().error.code).toBe('UPSTREAM_PROVIDER_FAILED')
  })

  it('GET /api/v1/models lists every provider models', async () => {
    const app = appWith(seedState())
    const ok = await app.inject({ method: 'GET', url: '/api/v1/models' })
    expect(ok.statusCode).toBe(200)
    expect(ok.json().items.map((m: Model) => m.providerId)).toEqual(['p_1', 'p_2'])
    expect(ok.json().nextCursor).toBeNull()
  })

  it('a malformed limit is 400 INVALID_QUERY (R5/R16)', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'GET', url: '/api/v1/providers?limit=zero' })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_QUERY')
  })

  it('POST accepts a models override map and hands it to the service intact (R43〔2026-12-04 补〕)', async () => {
    const state = seedState()
    const app = appWith(state)
    const models = { 'm-x': { contextWindow: 400_000, reasoningEffort: 'low', compat: ['temperature_one'] } }
    const ok = await app.inject({ method: 'POST', url: '/api/v1/providers', payload: { providerType: 'gemini', name: 'G', models } })
    expect(ok.statusCode).toBe(201)
    expect(state.created[0]).toEqual({ providerType: 'gemini', name: 'G', models })
  })

  it('PATCH applies models wholesale and the resource echoes models + effectiveModels (R43〔2026-12-04 补〕)', async () => {
    const state = seedState()
    state.providers[0] = {
      ...state.providers[0]!,
      models: { 'gpt-4o': { reasoning: false } },
      effectiveModels: { 'gpt-4o': { contextWindow: 128_000, maxOutput: 16_384, reasoning: false } },
    }
    const app = appWith(state)
    const ok = await app.inject({ method: 'PATCH', url: '/api/v1/providers/p_1', payload: { models: { 'gpt-4o': { reasoningEffort: 'high' } } } })
    expect(ok.statusCode).toBe(200)
    expect(ok.json().models).toEqual({ 'gpt-4o': { reasoningEffort: 'high' } })
    expect(ok.json().effectiveModels).toEqual({ 'gpt-4o': { contextWindow: 128_000, maxOutput: 16_384, reasoning: false } })
  })

  it('an invalid override is 400 INVALID_BODY with the offending path (R43〔2026-12-04 补〕)', async () => {
    const app = appWith(seedState())
    const bad = await app.inject({
      method: 'PATCH',
      url: '/api/v1/providers/p_1',
      payload: { models: { 'm-x': { contextWindow: 0 } } },
    })
    expect(bad.statusCode).toBe(400)
    expect(bad.json().error.code).toBe('INVALID_BODY')
    expect(bad.json().error.details.path).toContain('models')
    const unknownRule = await app.inject({
      method: 'PATCH',
      url: '/api/v1/providers/p_1',
      payload: { models: { 'm-x': { compat: ['no_such_rule'] } } },
    })
    expect(unknownRule.statusCode).toBe(400)
  })

  it('POST …/models/sync/preview answers the diff without a body and maps 404/502 (R49/E52)', async () => {
    const okApp = appWith(seedState())
    const ok = await okApp.inject({ method: 'POST', url: '/api/v1/providers/p_1/models/sync/preview' })
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toEqual({
      added: [{ id: 'claude-sonnet-4-5', providerId: 'p_2', label: 'claude-sonnet-4-5', contextWindow: 200000, maxOutput: 64000 }],
      missing: [{ id: 'gpt-4o', providerId: 'p_1', label: 'gpt-4o', contextWindow: 128000, maxOutput: 16384 }],
      unchanged: ['kept-model'],
    })
    const missing = await okApp.inject({ method: 'POST', url: '/api/v1/providers/p_x/models/sync/preview' })
    expect(missing.statusCode).toBe(404)
    expect(missing.json().error.code).toBe('PROVIDER_NOT_FOUND')
    const state = seedState()
    state.failSyncWith = { code: 'UPSTREAM_PROVIDER_FAILED', message: 'model listing failed: endpoint unreachable' }
    const bad = await appWith(state).inject({ method: 'POST', url: '/api/v1/providers/p_1/models/sync/preview' })
    expect(bad.statusCode).toBe(502)
    expect(bad.json().error.code).toBe('UPSTREAM_PROVIDER_FAILED')
  })

  it('POST …/models/sync forwards the optional add/keep body and rejects a malformed one (R49/E54)', async () => {
    const state = seedState()
    const app = appWith(state)
    const ok = await app.inject({
      method: 'POST',
      url: '/api/v1/providers/p_1/models/sync',
      payload: { add: ['m-c'], keep: [] },
    })
    expect(ok.statusCode).toBe(200)
    expect(state.syncBodies).toEqual([{ add: ['m-c'], keep: [] }])
    // An empty object and an absent body both reach the service as-is (wholesale, E55).
    await app.inject({ method: 'POST', url: '/api/v1/providers/p_1/models/sync', payload: {} })
    await app.inject({ method: 'POST', url: '/api/v1/providers/p_1/models/sync' })
    expect(state.syncBodies).toEqual([{ add: ['m-c'], keep: [] }, {}, undefined])
    const bad = await app.inject({ method: 'POST', url: '/api/v1/providers/p_1/models/sync', payload: { add: 'm-c' } })
    expect(bad.statusCode).toBe(400)
    expect(bad.json().error.code).toBe('INVALID_BODY')
    expect(bad.json().error.details.path).toBe('add')
    const unknown = await app.inject({ method: 'POST', url: '/api/v1/providers/p_1/models/sync', payload: { surprise: 1 } })
    expect(unknown.statusCode).toBe(400)
  })

  it('POST /api/v1/providers/:id/models creates a custom model (201) and forwards the body (R51/E58)', async () => {
    const state = seedState()
    const app = appWith(state)
    const ok = await app.inject({
      method: 'POST',
      url: '/api/v1/providers/p_1/models',
      payload: { id: 'my-gw/model-x', kind: 'chat', displayName: 'X', contextWindow: 1000000, maxOutput: 32000 },
    })
    expect(ok.statusCode).toBe(201)
    expect(ok.json()).toEqual({
      id: 'my-gw/model-x',
      providerId: 'p_1',
      label: 'X',
      contextWindow: 1000000,
      maxOutput: 32000,
      enabled: true,
      kind: 'chat',
      custom: true,
    })
    expect(state.addModelBodies).toEqual([
      { id: 'my-gw/model-x', kind: 'chat', displayName: 'X', contextWindow: 1000000, maxOutput: 32000 },
    ])
    // The new model shows up in the per-provider list.
    const listed = await app.inject({ method: 'GET', url: '/api/v1/providers/p_1/models' })
    expect(listed.json().items.map((m: Model) => m.id)).toEqual(['gpt-4o', 'my-gw/model-x'])
  })

  it('POST …/models rejects a malformed body with INVALID_BODY (R51/E58)', async () => {
    const app = appWith(seedState())
    const spaced = await app.inject({ method: 'POST', url: '/api/v1/providers/p_1/models', payload: { id: 'bad id' } })
    expect(spaced.statusCode).toBe(400)
    expect(spaced.json().error.code).toBe('INVALID_BODY')
    expect(spaced.json().error.details.path).toBe('id')
    const unknownField = await app.inject({ method: 'POST', url: '/api/v1/providers/p_1/models', payload: { id: 'x', surprise: 1 } })
    expect(unknownField.statusCode).toBe(400)
    expect(unknownField.json().error.details.path).toBe('surprise')
    const missing = await app.inject({ method: 'POST', url: '/api/v1/providers/p_1/models' })
    expect(missing.statusCode).toBe(400)
  })

  it('POST …/models maps duplicate (409) and unknown provider (404) from the service (R51/E58)', async () => {
    const state = seedState()
    const app = appWith(state)
    const duplicate = await app.inject({ method: 'POST', url: '/api/v1/providers/p_1/models', payload: { id: 'gpt-4o' } })
    expect(duplicate.statusCode).toBe(409)
    expect(duplicate.json().error.code).toBe('MODEL_ALREADY_EXISTS')
    const missingProvider = await app.inject({ method: 'POST', url: '/api/v1/providers/p_x/models', payload: { id: 'm' } })
    expect(missingProvider.statusCode).toBe(404)
    expect(missingProvider.json().error.code).toBe('PROVIDER_NOT_FOUND')
  })

  it('DELETE /api/v1/providers/:id/models/:modelId removes a custom model (204) and maps 404s (R51/E59)', async () => {
    const state = seedState()
    state.models.push({
      id: 'm-x',
      providerId: 'p_1',
      label: 'm-x',
      contextWindow: 32768,
      maxOutput: 4096,
      custom: true,
    })
    const app = appWith(state)
    const ok = await app.inject({ method: 'DELETE', url: '/api/v1/providers/p_1/models/m-x' })
    expect(ok.statusCode).toBe(204)
    expect(ok.body).toBe('')
    expect(state.removedModels).toEqual([{ providerId: 'p_1', modelId: 'm-x' }])
    expect(state.models.some((m) => m.id === 'm-x')).toBe(false)
    // A synced id (even with an override) and an unknown id are 404 MODEL_NOT_FOUND.
    const synced = await app.inject({ method: 'DELETE', url: '/api/v1/providers/p_1/models/gpt-4o' })
    expect(synced.statusCode).toBe(404)
    expect(synced.json().error.code).toBe('MODEL_NOT_FOUND')
    const unknownModel = await app.inject({ method: 'DELETE', url: '/api/v1/providers/p_1/models/m-zz' })
    expect(unknownModel.statusCode).toBe(404)
    expect(unknownModel.json().error.code).toBe('MODEL_NOT_FOUND')
    const missingProvider = await app.inject({ method: 'DELETE', url: '/api/v1/providers/p_x/models/m-x' })
    expect(missingProvider.statusCode).toBe(404)
    expect(missingProvider.json().error.code).toBe('PROVIDER_NOT_FOUND')
  })
})
