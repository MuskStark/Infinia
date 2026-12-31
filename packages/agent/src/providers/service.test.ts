import { describe, expect, it } from 'vitest'

import { PROVIDER_SECRET_PREFIX, PROVIDER_SEQ_KEY, StoredSecretSchema, modelsKey } from './keys.js'
import type { StoredProvider, StoredSecret } from './keys.js'
import { ProviderError } from './errors.js'
import { createProvider, fakeFactory, frozen, providerWorld, seedDefaultModel } from './testing.js'
import type { RecordedFactory } from './testing.js'

/**
 * Provider configuration service (S-15 provider routes, R23 key hygiene):
 * CRUD one positive and one error path each, the key never appears in any
 * return value, PATCH without `apiKey` keeps the stored one, `test` maps a
 * failing fake upstream to `ok:false` (R24), and sync falls back to the
 * catalog filtered by provider type (card: 并标明).
 */

const SECRET = 'sk-super-secret-1234'

/** The shipped catalog snapshot, reduced to one id per vendor. */
const SMALL_CATALOG = [
  { id: 'gpt-4o', contextWindow: 128000, maxOutput: 16384 },
  { id: 'claude-sonnet-4-5', contextWindow: 200000, maxOutput: 64000 },
  { id: 'gemini-2.0-flash', contextWindow: 1048576, maxOutput: 8192 },
]

describe('ProviderService CRUD', () => {
  it('create returns the Provider view with hasApiKey and stores the key privately', async () => {
    const { service, store } = providerWorld()
    const created = await createProvider(service)
    expect(created).toEqual({
      id: 'p_1',
      providerType: 'openai-compatible',
      name: 'Main',
      // R48〔2026-12-04 补〕: the view always carries enablement and the
      // write-only headers as key names only.
      enabled: true,
      presetId: null,
      headerNames: [],
      // R29/R52〔2026-12-26 补〕: the view always carries the effective mode;
      // absent storage reads as `free` (E69/E60).
      billingMode: 'free',
      hasApiKey: true,
      effectiveModels: {}, // R43〔2026-12-04 补〕: derived summary, empty without overrides.
    })
    expect((await store.get(`${PROVIDER_SECRET_PREFIX}p_1`)) as StoredSecret | null).toEqual({ apiKey: SECRET })
    expect((await store.get('providers/item/p_1')) as StoredProvider | null).toEqual({
      id: 'p_1',
      providerType: 'openai-compatible',
      name: 'Main',
    })
  })

  it('create without an apiKey stores hasApiKey:false', async () => {
    const { service } = providerWorld()
    const created = await createProvider(service, { apiKey: undefined, name: 'Keyless' })
    expect(created.hasApiKey).toBe(false)
  })

  it('create rejects an unknown field with INVALID_BODY and a path', async () => {
    const { service } = providerWorld()
    const error = await service
      .create({ providerType: 'openai-compatible', name: 'X', unknown: true })
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ProviderError)
    expect(error).toMatchObject({ code: 'INVALID_BODY' })
    expect(String((error as ProviderError).path)).toContain('unknown')
  })

  it('create with a model seeds that model into the provider list〔2026-12-03 补〕', async () => {
    const { service, factory } = providerWorld(fakeFactory({ catalog: SMALL_CATALOG }))
    await createProvider(service, { model: 'gpt-4o' })
    const listed = await service.models('p_1')
    expect(listed.items).toEqual([
      // R48/R25〔2026-12-04 补〕: views carry enabled + the effective kind.
      { id: 'gpt-4o', providerId: 'p_1', label: 'gpt-4o', contextWindow: 128000, maxOutput: 16384, enabled: true, kind: 'chat' },
    ])
    // `GET /models` aggregates the seeded list without any sync round trip.
    const all = await service.listAllModels()
    expect(all.items.map((model) => `${model.providerId}:${model.id}`)).toEqual(['p_1:gpt-4o'])
    // The limits come from the static catalog; the factory has no listing capability.
    expect(factory.listModels).toBeUndefined()
  })

  it('create rejects an unknown providerType with INVALID_BODY', async () => {
    const { service } = providerWorld()
    await expect(service.create({ providerType: 'vendor-x', name: 'X' })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'providerType',
    })
  })

  it('list pages providers in id order with the opaque cursor', async () => {
    const { service } = providerWorld()
    await createProvider(service, { name: 'A' })
    await createProvider(service, { name: 'B' })
    const first = await service.list({ limit: 1 })
    expect(first.items.map((provider) => provider.name)).toEqual(['A'])
    expect(first.nextCursor).toBe('p_1')
    const second = await service.list({ limit: 1, cursor: first.nextCursor ?? '' })
    expect(second.items.map((provider) => provider.name)).toEqual(['B'])
    expect(second.nextCursor).toBeNull()
  })

  it('update changes name and baseUrl and keeps the stored key when the patch has none', async () => {
    const { service, factory } = providerWorld()
    await createProvider(service)
    const updated = await service.update('p_1', { name: 'Renamed', baseUrl: 'https://proxy.example/v1' })
    expect(updated).toEqual({
      id: 'p_1',
      providerType: 'openai-compatible',
      name: 'Renamed',
      baseUrl: 'https://proxy.example/v1',
      enabled: true, // R48〔2026-12-04 补〕
      presetId: null,
      headerNames: [],
      billingMode: 'free', // R29/R52〔2026-12-26 补〕: absent storage reads as `free` (E69)
      hasApiKey: true,
      effectiveModels: {}, // R43〔2026-12-04 补〕: derived summary, empty without overrides.
    })
    // The retained key must still reach ports built for this provider.
    await service.test('p_1')
    expect(factory.configs[0]?.apiKey).toBe(SECRET)
  })

  it('update replaces the key when the body carries a new one (write-only)', async () => {
    const { service, factory } = providerWorld()
    await createProvider(service)
    await service.update('p_1', { apiKey: 'sk-second-key' })
    await service.test('p_1')
    expect(factory.configs[0]?.apiKey).toBe('sk-second-key')
  })

  it('update on an unknown id is PROVIDER_NOT_FOUND; a bad field is INVALID_BODY first', async () => {
    const { service } = providerWorld()
    await expect(service.update('p_missing', { name: 'X' })).rejects.toMatchObject({
      code: 'PROVIDER_NOT_FOUND',
    })
    await expect(service.update('p_missing', { name: 42 })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'name',
    })
  })

  it('remove drops the record, the private key and the synced models', async () => {
    const { service, store } = providerWorld()
    await createProvider(service)
    await service.syncModels('p_1')
    await service.remove('p_1')
    expect(await service.list()).toEqual({ items: [], nextCursor: null })
    expect(await store.get(`${PROVIDER_SECRET_PREFIX}p_1`)).toBeNull()
    expect(await store.get('providers/models/p_1')).toBeNull()
    await expect(service.remove('p_1')).rejects.toMatchObject({ code: 'PROVIDER_NOT_FOUND' })
  })

  it('ids come from a monotonic seq counter that never re-issues', async () => {
    const { service, store } = providerWorld()
    const a = await createProvider(service)
    const b = await createProvider(service)
    expect([a.id, b.id]).toEqual(['p_1', 'p_2'])
    expect(await store.get(PROVIDER_SEQ_KEY)).toBe(2)
  })
})

describe('ProviderService key hygiene (R23)', () => {
  it('no CRUD return value ever contains the apiKey', async () => {
    const { service } = providerWorld()
    const created = await createProvider(service)
    const listed = await service.list()
    const updated = await service.update('p_1', { name: 'Renamed' })
    expect(frozen(created)).not.toContain(SECRET)
    expect(frozen(listed)).not.toContain(SECRET)
    expect(frozen(updated)).not.toContain(SECRET)
    expect(frozen(updated)).not.toContain('sk-second-key')
  })

  it('an empty-string apiKey counts as no key', async () => {
    const { service, store } = providerWorld()
    const created = await createProvider(service, { apiKey: '' })
    expect(created.hasApiKey).toBe(false)
    expect(await store.get(`${PROVIDER_SECRET_PREFIX}p_1`)).toBeNull()
  })

  it('a stored value that fails the secret schema reads as no key', async () => {
    const { service, store } = providerWorld()
    await createProvider(service, { apiKey: undefined })
    expect(StoredSecretSchema.safeParse({ apiKey: 'k' }).success).toBe(true)
    // Deliberately corrupt: a bare string is not a StoredSecret document.
    await store.set(`${PROVIDER_SECRET_PREFIX}p_1`, 'k')
    expect((await service.list()).items[0]?.hasApiKey).toBe(false)
  })
})

describe('ProviderService.test (S-15 R24)', () => {
  it('a working fake upstream answers ok with a non-negative latency', async () => {
    const { service } = providerWorld()
    await createProvider(service)
    const result = await service.test('p_1')
    expect(result.ok).toBe(true)
    expect(result.latencyMs).toBe(0)
    expect(result.error).toBeUndefined()
  })

  it('a failing fake upstream answers ok:false with the classified code, key redacted', async () => {
    const failing = fakeFactory({
      failWith: Object.assign(new Error(`Incorrect API key provided: ${SECRET}`), {
        code: 'UPSTREAM_AUTH_FAILED',
      }),
    })
    const { service } = providerWorld(failing)
    await createProvider(service)
    const result = await service.test('p_1')
    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('UPSTREAM_AUTH_FAILED')
    expect(result.error?.message).not.toContain(SECRET)
    expect(result.error?.message).toContain('***')
  })

  it('an unclassified failure collapses to UPSTREAM_PROVIDER_FAILED (S-06 上游错误码表)', async () => {
    const { service } = providerWorld(fakeFactory({ failWith: new Error('socket hung up') }))
    await createProvider(service)
    expect((await service.test('p_1')).error?.code).toBe('UPSTREAM_PROVIDER_FAILED')
  })

  it('a provider without a stored key answers ok:false without contacting anything', async () => {
    const { service, factory } = providerWorld()
    await createProvider(service, { apiKey: undefined })
    const result = await service.test('p_1')
    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('UPSTREAM_AUTH_FAILED')
    expect(factory.configs).toEqual([])
  })

  it('a provider with no synced model is probed by listing models, not by a guessed model〔2026-12-03 补〕', async () => {
    // Setup step 1 tests the connection before any model is known; a chat
    // probe with a catalog guess (`gpt-4o`) fails on every other vendor.
    const { service, factory } = providerWorld(fakeFactory({ listings: [{ id: 'deepseek-chat' }] }))
    await createProvider(service)
    const result = await service.test('p_1')
    expect(result.ok).toBe(true)
    expect(factory.configs).toEqual([]) // no chat port was built
  })

  it('a listing probe reports an upstream auth failure as ok:false, key redacted〔2026-12-03 补〕', async () => {
    const failing = fakeFactory({
      listings: [],
      failWith: Object.assign(new Error(`Authentication Fails: ${SECRET}`), { code: 'UPSTREAM_AUTH_FAILED' }),
    })
    const { service } = providerWorld(failing)
    await createProvider(service)
    const result = await service.test('p_1')
    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('UPSTREAM_AUTH_FAILED')
    expect(result.error?.message).not.toContain(SECRET)
  })

  it('a stored list that is only the catalog fallback still counts as "no model known"〔2026-12-03 补〕', async () => {
    // A sync that could not reach an upstream leaves the generic catalog in
    // storage; it says nothing about which model the vendor serves.
    const noListing = fakeFactory({ catalog: SMALL_CATALOG })
    const { service, store, factory } = providerWorld(noListing)
    await createProvider(service)
    await service.syncModels('p_1')
    expect((await service.models('p_1')).items.map((model) => model.id)).toContain('gpt-4o')
    // Later the host gains listing capability (upgrade) — the probe must not
    // trust the catalog-shaped list.
    const withListing = { ...noListing, create: noListing.create, listModels: async () => [{ id: 'vendor-chat' }] }
    const upgraded = providerWorld(withListing)
    await upgraded.store.set('providers/item/p_1', (await store.get('providers/item/p_1')) as string)
    await upgraded.store.set(`${PROVIDER_SECRET_PREFIX}p_1`, (await store.get(`${PROVIDER_SECRET_PREFIX}p_1`)) as string)
    await upgraded.store.set('providers/models/p_1', (await store.get('providers/models/p_1')) as string)
    expect((await upgraded.service.test('p_1')).ok).toBe(true)
    expect(upgraded.factory.configs).toEqual([])
    expect(factory.configs).toEqual([])
  })

  it('a provider whose models were synced is probed with its own first model〔2026-12-03 补〕', async () => {
    const { service, factory } = providerWorld(fakeFactory({ catalog: SMALL_CATALOG, listings: [{ id: 'vendor-chat' }] }))
    await createProvider(service)
    await service.syncModels('p_1')
    factory.configs.length = 0
    expect((await service.test('p_1')).ok).toBe(true)
    expect(factory.configs.map((config) => config.model)).toEqual(['vendor-chat'])
  })

  it('test on an unknown id throws PROVIDER_NOT_FOUND', async () => {
    const { service } = providerWorld()
    await expect(service.test('p_missing')).rejects.toMatchObject({ code: 'PROVIDER_NOT_FOUND' })
  })
})

describe('ProviderService.syncModels', () => {
  it('without a listModels capability it falls back to the catalog filtered by type', async () => {
    const { service } = providerWorld(fakeFactory({ catalog: SMALL_CATALOG }))
    await createProvider(service)
    const page = await service.syncModels('p_1')
    expect(page.items.map((model) => model.id)).toEqual(['gpt-4o'])
    expect(page.items.every((model) => model.providerId === 'p_1')).toBe(true)
    // The sync persists: GET models returns the same list.
    const listed = await service.models('p_1')
    expect(listed.items.map((model) => model.id)).toEqual(['gpt-4o'])
  })

  it('with the listModels capability it persists the upstream listing', async () => {
    const { service } = providerWorld(
      fakeFactory({ catalog: SMALL_CATALOG, listings: [{ id: 'vendor-large', label: 'Vendor Large' }] }),
    )
    await createProvider(service)
    const page = await service.syncModels('p_1')
    // 〔2026-12-04 补〕vendor-large is catalog-unknown, so the persisted entry
    // also carries the R36 default-context flag (specs/web R36).
    expect(page.items).toEqual([
      {
        id: 'vendor-large',
        providerId: 'p_1',
        label: 'Vendor Large',
        contextWindow: 32768,
        maxOutput: 4096,
        contextWindowIsDefault: true,
        enabled: true, // R48/R25〔2026-12-04 补〕: views carry enablement + kind.
        kind: 'chat',
      },
    ])
    expect((await service.models('p_1')).items).toEqual(page.items)
  })

  it('synced models missing from the catalog carry contextWindowIsDefault (specs/web R36)〔2026-12-04 补〕', async () => {
    const { service } = providerWorld(
      fakeFactory({ catalog: SMALL_CATALOG, listings: [{ id: 'vendor-large', label: 'Vendor Large' }] }),
    )
    await createProvider(service)
    const page = await service.syncModels('p_1')
    // vendor-large is absent from the catalog: its 32768 is the conservative default.
    expect(page.items.map((model) => model.contextWindowIsDefault)).toEqual([true])
    // The catalog fallback list is catalog-sourced: its entries carry no flag.
    const fallback = providerWorld(fakeFactory({ catalog: SMALL_CATALOG }))
    await createProvider(fallback.service)
    const fallbackPage = await fallback.service.syncModels('p_1')
    expect(fallbackPage.items.map((model) => model.contextWindowIsDefault)).toEqual([undefined])
    // The create-time seed marks a catalog-unknown model too.
    await createProvider(fallback.service, { name: 'Seeded', model: 'vendor-unknown' })
    const seeded = await fallback.service.models('p_2')
    expect(seeded.items.map((model) => model.contextWindowIsDefault)).toEqual([true])
    // E66: a list persisted before the catalog was wired (or grew) holds the
    // old default — read time answers the CURRENT catalog window, and only a
    // true catalog miss keeps its stored number under the flag.
    const stale = providerWorld(fakeFactory({ catalog: SMALL_CATALOG }))
    await createProvider(stale.service)
    await stale.store.set(modelsKey('p_1'), [
      { id: 'gpt-4o', label: 'gpt-4o', contextWindow: 32768, maxOutput: 4096 },
      { id: 'vendor-x', label: 'vendor-x', contextWindow: 32768, maxOutput: 4096 },
    ])
    const stalePage = await stale.service.models('p_1')
    expect(stalePage.items.map((model) => [model.contextWindow, model.contextWindowIsDefault])).toEqual([
      [128000, undefined],
      [32768, true],
    ])
  })

  it('an upstream listing failure is UPSTREAM_PROVIDER_FAILED with the key redacted', async () => {
    const failing: RecordedFactory = {
      ...fakeFactory({ listings: [] }),
      listModels: async () => {
        throw new Error(`401 Unauthorized for ${SECRET}`)
      },
    }
    const { service } = providerWorld(failing)
    await createProvider(service)
    const error = await service.syncModels('p_1').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ProviderError)
    expect(error).toMatchObject({ code: 'UPSTREAM_PROVIDER_FAILED' })
    expect((error as Error).message).not.toContain(SECRET)
  })

  it('sync on an unknown id throws PROVIDER_NOT_FOUND', async () => {
    const { service } = providerWorld()
    await expect(service.syncModels('p_missing')).rejects.toMatchObject({ code: 'PROVIDER_NOT_FOUND' })
  })

  it('GET /models aggregates every provider list in provider order', async () => {
    const { service } = providerWorld(fakeFactory({ catalog: SMALL_CATALOG }))
    await createProvider(service, { name: 'A' })
    await createProvider(service, { name: 'B', providerType: 'anthropic' })
    await service.syncModels('p_1')
    await service.syncModels('p_2')
    const page = await service.listAllModels()
    const providers = page.items.map((model) => model.providerId)
    expect(providers).toEqual([...providers].sort())
    expect(new Set(providers)).toEqual(new Set(['p_1', 'p_2']))
  })
})

describe('ProviderService.isConfigured (启动域 GET /setup/status)', () => {
  it('a fresh store reports neither a configured provider nor a default model', async () => {
    const { service } = providerWorld()
    await expect(service.isConfigured()).resolves.toEqual({
      hasProvider: false,
      hasDefaultModel: false,
    })
  })

  it('a keyed provider alone flips hasProvider only', async () => {
    const { service } = providerWorld()
    await createProvider(service)
    await expect(service.isConfigured()).resolves.toEqual({
      hasProvider: true,
      hasDefaultModel: false,
    })
  })

  it('a keyless provider does not count as configured (R23)', async () => {
    const { service, store } = providerWorld()
    await createProvider(service, { apiKey: undefined })
    await seedDefaultModel(store, 'gpt-4o')
    await expect(service.isConfigured()).resolves.toEqual({
      hasProvider: false,
      hasDefaultModel: true,
    })
  })

  it('a null default model id does not count as configured (R11)', async () => {
    const { service, store } = providerWorld()
    await createProvider(service)
    await seedDefaultModel(store, null)
    await expect(service.isConfigured()).resolves.toEqual({
      hasProvider: true,
      hasDefaultModel: false,
    })
  })

  it('a keyed provider plus a default model clears setup on both inputs', async () => {
    const { service, store } = providerWorld()
    await createProvider(service)
    await seedDefaultModel(store, 'gpt-4o')
    await expect(service.isConfigured()).resolves.toEqual({
      hasProvider: true,
      hasDefaultModel: true,
    })
  })

  it('removing the last keyed provider flips hasProvider back', async () => {
    const { service, store } = providerWorld()
    await createProvider(service)
    await seedDefaultModel(store, 'gpt-4o')
    await service.remove('p_1')
    await expect(service.isConfigured()).resolves.toEqual({
      hasProvider: false,
      hasDefaultModel: true,
    })
  })
})
