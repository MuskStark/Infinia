import { describe, expect, it } from 'vitest'

import { itemKey } from './keys.js'
import { ProviderError } from './errors.js'
import { createProvider, fakeFactory, frozen, providerWorld, seedDefaultModel } from './testing.js'
import type { JsonValue } from '@infinia/v2-protocol'

/**
 * Provider enable/preset/header fields and the effective model kind (S-15
 * R48〔2026-12-04 补〕; specs/providers R25, card C0; field semantics ported
 * from Cherry Studio `shared/data/types/provider.ts` isEnabled /
 * presetProviderId / settings.extraHeaders). Header values are write-only
 * like the R23 apiKey; disabled providers and models drop out of the global
 * model list, resolution and the setup probe.
 */

const SECRET = 'sk-super-secret-1234'
const HEADER_VALUE = 'gateway-token-value'

/** Catalog with kind-carrying entries (ids shaped to pass the sync fallback). */
const KIND_CATALOG = [
  { id: 'gpt-embed', contextWindow: 8192, maxOutput: 2048, kind: 'embedding' as const },
  { id: 'gpt-rerank', contextWindow: 4096, maxOutput: 1024, kind: 'rerank' as const },
  { id: 'gpt-chat', contextWindow: 128000, maxOutput: 16384 },
]

describe('ProviderService new provider fields (S-15 R48)', () => {
  it('create stores enabled/presetId/headers; the view echoes names only, never values', async () => {
    const { service, store } = providerWorld()
    const created = await service.create({
      providerType: 'openai-compatible',
      name: '网关',
      enabled: false,
      presetId: 'silicon',
      headers: { 'X-Gateway-Token': HEADER_VALUE },
      apiKey: SECRET,
    })
    expect(created.enabled).toBe(false)
    expect(created.presetId).toBe('silicon')
    expect(created.headerNames).toEqual(['X-Gateway-Token'])
    // The write-only guarantee: no return value ever carries the header value.
    expect(frozen(created)).not.toContain(HEADER_VALUE)
    // The stored record keeps the value privately (like the R23 key slot).
    const stored = (await store.get(itemKey('p_1'))) as JsonValue
    expect(frozen(stored)).toContain(HEADER_VALUE)
    // And the parsed stored record keeps the fields for the next read.
    const listed = await service.list()
    expect(listed.items).toEqual([
      expect.objectContaining({ id: 'p_1', enabled: false, presetId: 'silicon', headerNames: ['X-Gateway-Token'] }),
    ])
  })

  it('a provider without the fields reads enabled:true and headerNames:[] (old records)', async () => {
    const { service } = providerWorld()
    const created = await createProvider(service)
    expect(created.enabled).toBe(true)
    expect(created.headerNames).toEqual([])
    expect(created.presetId).toBeNull()
  })

  it('PATCH merges: absent keeps, present replaces, {} headers and null presetId clear', async () => {
    const { service } = providerWorld()
    await service.create({
      providerType: 'openai-compatible',
      name: '网关',
      presetId: 'silicon',
      headers: { 'X-A': 'va', 'X-B': 'vb' },
    })
    // Absent fields keep the stored ones.
    const kept = await service.update('p_1', { name: '改名' })
    expect(kept.presetId).toBe('silicon')
    expect(kept.headerNames).toEqual(['X-A', 'X-B'])
    // Present headers replace wholesale (R43 semantics for the map fields).
    const replaced = await service.update('p_1', { headers: { 'X-C': 'vc' } })
    expect(replaced.headerNames).toEqual(['X-C'])
    // Empty headers clear; null presetId clears the preset link.
    const cleared = await service.update('p_1', { headers: {}, presetId: null })
    expect(cleared.headerNames).toEqual([])
    expect(cleared.presetId).toBeNull()
    // enabled rides the same merge.
    expect((await service.update('p_1', { enabled: false })).enabled).toBe(false)
    expect((await service.update('p_1', {})).enabled).toBe(false)
    expect((await service.update('p_1', { enabled: true })).enabled).toBe(true)
  })

  it('a stored record from before the fields parses unchanged (additive)', async () => {
    const { service, store } = providerWorld()
    await createProvider(service)
    // Simulate a pre-C0 record: no enabled/presetId/headers keys at all.
    const raw = (await store.get(itemKey('p_1'))) as JsonValue
    const legacy = JSON.parse(frozen(raw)) as Record<string, unknown>
    delete legacy['presetId']
    await store.set(itemKey('p_1'), legacy as JsonValue)
    const view = await service.update('p_1', {})
    expect(view.enabled).toBe(true)
    expect(view.headerNames).toEqual([])
  })

  it('PATCH rejects an unknown kind with INVALID_BODY (S-15 E51)', async () => {
    const { service } = providerWorld()
    await createProvider(service)
    const error = await service
      .update('p_1', { models: { 'gpt-chat': { kind: 'vector' as unknown as 'chat' } } })
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ProviderError)
    expect(error).toMatchObject({ code: 'INVALID_BODY' })
  })
})

describe('ProviderService disabled filtering (S-15 R48/E49)', () => {
  it('GET /models drops disabled providers and disabled models; per-provider list keeps them', async () => {
    const { service } = providerWorld(fakeFactory({ catalog: KIND_CATALOG }))
    await createProvider(service, { name: 'A' })
    await service.syncModels('p_1')
    // Disable one model via its override, then the whole provider.
    await service.update('p_1', { models: { 'gpt-embed': { enabled: false } } })
    await service.update('p_1', { enabled: false })

    const all = await service.listAllModels()
    expect(all.items).toEqual([]) // the disabled provider's models are all gone

    // The per-provider list still returns everything (the UI renders toggles).
    const own = await service.models('p_1')
    expect(own.items.length).toBe(3)
  })

  it('an enabled provider keeps its enabled models in GET /models', async () => {
    const { service } = providerWorld(fakeFactory({ catalog: KIND_CATALOG }))
    await createProvider(service, { name: 'A' })
    await service.syncModels('p_1')
    const all = await service.listAllModels()
    expect(all.items.map((model) => model.id)).toEqual(['gpt-chat', 'gpt-embed', 'gpt-rerank'])
  })

  it('a disabled model override alone hides that model from GET /models', async () => {
    const { service } = providerWorld(fakeFactory({ catalog: KIND_CATALOG }))
    await createProvider(service, { name: 'A' })
    await service.syncModels('p_1')
    const listing = await service.syncModels('p_1')
    const target = listing.items[0]!.id
    await service.update('p_1', { models: { [target]: { enabled: false } } })
    const all = await service.listAllModels()
    expect(all.items.some((model) => model.id === target)).toBe(false)
  })

  it('resolveChat skips a disabled provider and a disabled model', async () => {
    const { service, store } = providerWorld(fakeFactory({ catalog: KIND_CATALOG }))
    await createProvider(service, { name: 'A' })
    await service.syncModels('p_1')
    await seedDefaultModel(store, 'gpt-chat')

    // Disable the model itself → UNPROCESSABLE_NO_MODEL (no other provider).
    await service.update('p_1', { models: { 'gpt-chat': { enabled: false } } })
    const modelDisabled = await service.resolveChat('gpt-chat')
    expect('error' in modelDisabled && modelDisabled.error).toBe('UNPROCESSABLE_NO_MODEL')

    // Re-enable the model, disable the provider → same outcome.
    await service.update('p_1', { models: { 'gpt-chat': { enabled: true } }, enabled: false })
    const providerDisabled = await service.resolveChat('gpt-chat')
    expect('error' in providerDisabled && providerDisabled.error).toBe('UNPROCESSABLE_NO_MODEL')
  })

  it('resolveChat prefers the second provider when the first is disabled', async () => {
    const { service, store } = providerWorld(fakeFactory({ catalog: KIND_CATALOG }))
    await createProvider(service, { name: 'A' })
    await createProvider(service, { name: 'B' })
    await service.syncModels('p_1')
    await service.syncModels('p_2')
    await seedDefaultModel(store, 'gpt-chat')
    await service.update('p_1', { enabled: false })
    const resolved = await service.resolveChat('gpt-chat')
    expect('error' in resolved).toBe(false)
    if (!('error' in resolved)) expect(resolved.providerId).toBe('p_2')
  })

  it('test on a disabled provider answers PROVIDER_DISABLED without contacting the upstream', async () => {
    const { service, factory } = providerWorld(fakeFactory({ listings: [] }))
    await createProvider(service)
    await service.update('p_1', { enabled: false })
    const result = await service.test('p_1')
    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('PROVIDER_DISABLED')
    // No probe: neither a listing nor a chat request reached the factory.
    expect(factory.configs).toEqual([])
    expect(factory.connections).toEqual([])
  })

  it('isConfigured ignores disabled providers (the setup probe skips them)', async () => {
    const { service } = providerWorld()
    await createProvider(service)
    expect((await service.isConfigured()).hasProvider).toBe(true)
    await service.update('p_1', { enabled: false })
    expect((await service.isConfigured()).hasProvider).toBe(false)
  })
})

describe('ProviderService effective model kind (specs/providers R25/E58)', () => {
  it('the Model view always carries enabled and the effective kind', async () => {
    const { service } = providerWorld(fakeFactory({ catalog: KIND_CATALOG }))
    await createProvider(service, { name: 'A' })
    const listed = await service.syncModels('p_1')
    expect(listed.items).toEqual([
      { id: 'gpt-chat', providerId: 'p_1', label: 'gpt-chat', contextWindow: 128000, maxOutput: 16384, enabled: true, kind: 'chat' },
      { id: 'gpt-embed', providerId: 'p_1', label: 'gpt-embed', contextWindow: 8192, maxOutput: 2048, enabled: true, kind: 'embedding' },
      { id: 'gpt-rerank', providerId: 'p_1', label: 'gpt-rerank', contextWindow: 4096, maxOutput: 1024, enabled: true, kind: 'rerank' },
    ])
  })

  it('an override kind wins over the catalog capability', async () => {
    const { service } = providerWorld(fakeFactory({ catalog: KIND_CATALOG }))
    await createProvider(service, { name: 'A' })
    await service.syncModels('p_1')
    await service.update('p_1', { models: { 'gpt-embed': { kind: 'chat' } } })
    const views = await service.models('p_1')
    const embed = views.items.find((model) => model.id === 'gpt-embed')
    expect(embed?.kind).toBe('chat')
  })

  it('the override enabled:false shows up as enabled:false on the view', async () => {
    const { service } = providerWorld(fakeFactory({ catalog: KIND_CATALOG }))
    await createProvider(service, { name: 'A' })
    await service.syncModels('p_1')
    await service.update('p_1', { models: { 'gpt-chat': { enabled: false, kind: 'audio' } } })
    const views = await service.models('p_1')
    const m1 = views.items.find((model) => model.id === 'gpt-chat')
    expect(m1?.enabled).toBe(false)
    expect(m1?.kind).toBe('audio')
  })
})

describe('ProviderService custom headers reach the factory (S-06 R25/E57)', () => {
  it('resolveChat passes the stored headers as extraHeaders on the connection', async () => {
    const { service, factory } = providerWorld(fakeFactory({ catalog: KIND_CATALOG }))
    await service.create({
      providerType: 'openai-compatible',
      name: '网关',
      headers: { 'X-Gateway-Token': HEADER_VALUE },
      apiKey: SECRET,
    })
    const resolved = await service.resolveChat('gpt-chat')
    if ('error' in resolved) throw new Error(`expected a resolution: ${resolved.message}`)
    expect(resolved.port).toBeDefined()
    expect(factory.configs.at(-1)?.extraHeaders).toEqual({ 'X-Gateway-Token': HEADER_VALUE })
    // And the value never leaks into the resolution itself.
    expect(frozen(resolved)).not.toContain(HEADER_VALUE)
  })

  it('the listing probe path carries extraHeaders too', async () => {
    const { service, factory } = providerWorld(fakeFactory({ listings: [{ id: 'gpt-chat' }], catalog: KIND_CATALOG }))
    await service.create({
      providerType: 'openai-compatible',
      name: '网关',
      headers: { 'X-Gateway-Token': HEADER_VALUE },
      apiKey: SECRET,
    })
    await service.syncModels('p_1')
    expect(factory.connections[0]?.extraHeaders).toEqual({ 'X-Gateway-Token': HEADER_VALUE })
  })
})
