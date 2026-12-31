import { describe, expect, it } from 'vitest'

import { itemKey, modelsKey, PROVIDER_ITEM_PREFIX, PROVIDER_SEQ_KEY } from './keys.js'
import type { StoredModel, StoredProvider } from './keys.js'
import { createProvider, fakeFactory, providerWorld } from './testing.js'

/*
 * Provider billing facts (S-06 R29〔2026-12-26 补〕; HTTP S-15 R52, examples
 * E69/E70): `billingMode`/`currency` ride the record merge and the R52
 * currency constraint refuses an `api` mode without one before anything is
 * stored; the per-model `pricing` override round-trips into the Model views
 * while the synced-list storage never persists a price, and the R51 add
 * route carries it the same way.
 */

const CATALOG = [
  { id: 'm-a', contextWindow: 128000, maxOutput: 16384 },
  { id: 'm-b', contextWindow: 65536, maxOutput: 8192 },
]

/** A world with `m-a`/`m-b` synced, ready for the pricing overrides (E70). */
async function syncedWorld(): Promise<ReturnType<typeof providerWorld>> {
  const world = providerWorld(fakeFactory({ catalog: CATALOG, listings: [{ id: 'm-a' }, { id: 'm-b' }] }))
  await createProvider(world.service)
  await world.service.syncModels('p_1')
  return world
}

describe('billing mode and currency (R29/E69)', () => {
  it('a legacy record without the fields reads billingMode free and no currency', async () => {
    const { service, store } = providerWorld()
    await store.set(itemKey('p_1'), { id: 'p_1', providerType: 'openai-compatible', name: '旧' })
    const legacy = (await service.list()).items[0]
    expect(legacy?.billingMode).toBe('free')
    expect(legacy).not.toHaveProperty('currency')
  })

  it('a create without the fields reads free; a create with api and a currency stores both', async () => {
    const { service } = providerWorld()
    expect((await createProvider(service)).billingMode).toBe('free')
    const priced = await service.create({
      providerType: 'openai-compatible',
      name: 'Priced',
      apiKey: 'sk-super-secret-1234',
      billingMode: 'api',
      currency: 'CNY',
    })
    expect(priced.billingMode).toBe('api')
    expect(priced.currency).toBe('CNY')
  })

  it('a patch can set the mode together with its currency on a legacy record', async () => {
    const { service, store } = providerWorld()
    await store.set(itemKey('p_1'), { id: 'p_1', providerType: 'openai-compatible', name: '旧' })
    const updated = await service.update('p_1', { billingMode: 'api', currency: 'CNY' })
    expect(updated.billingMode).toBe('api')
    expect(updated.currency).toBe('CNY')
    const record = (await store.get(itemKey('p_1'))) as StoredProvider | null
    expect(record?.billingMode).toBe('api')
    expect(record?.currency).toBe('CNY')
  })

  it('PATCH api without a currency is refused with path currency and the store is unchanged', async () => {
    const { service, store } = providerWorld()
    await createProvider(service)
    const before = await store.get(itemKey('p_1'))
    await expect(service.update('p_1', { billingMode: 'api' })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'currency',
    })
    expect(await store.get(itemKey('p_1'))).toEqual(before)
  })

  it('create in api mode without a currency is refused before anything is stored', async () => {
    const { service, store } = providerWorld()
    await expect(
      service.create({ providerType: 'openai-compatible', name: 'X', apiKey: 'k', billingMode: 'api' }),
    ).rejects.toMatchObject({ code: 'INVALID_BODY', path: 'currency' })
    // E69: the store is unchanged — not even the id sequence moved.
    expect(await store.list(PROVIDER_ITEM_PREFIX)).toEqual([])
    expect(await store.get(PROVIDER_SEQ_KEY)).toBeNull()
  })

  it('a foreign currency and a foreign mode are schema-refused (E69)', async () => {
    const { service } = providerWorld()
    await createProvider(service)
    await expect(service.update('p_1', { billingMode: 'api', currency: 'EUR' })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'currency',
    })
    await expect(service.update('p_1', { billingMode: 'payg' })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'billingMode',
    })
  })

  it('subscription without a currency is fine — only api requires one', async () => {
    const { service } = providerWorld()
    await createProvider(service)
    const updated = await service.update('p_1', { billingMode: 'subscription' })
    expect(updated.billingMode).toBe('subscription')
    expect(updated).not.toHaveProperty('currency')
  })
})

describe('per-model pricing round-trip (R29/E70)', () => {
  it('a saved price rides the record and the Model views; unpriced entries keep the key absent', async () => {
    const { service, store } = await syncedWorld()
    const updated = await service.update('p_1', { models: { 'm-a': { pricing: { input: 0.5, output: 1.5 } } } })
    expect(updated.models?.['m-a']).toEqual({ pricing: { input: 0.5, output: 1.5 } })
    // The per-provider list carries the effective price...
    const perProvider = (await service.models('p_1')).items
    expect(perProvider.find((model) => model.id === 'm-a')?.pricing).toEqual({ input: 0.5, output: 1.5 })
    const unpriced = perProvider.find((model) => model.id === 'm-b')
    expect(unpriced).toBeDefined()
    expect(unpriced).not.toHaveProperty('pricing') // never null, never 0
    // ...and so does the global GET /models list.
    expect((await service.listAllModels()).items.find((model) => model.id === 'm-a')?.pricing).toEqual({
      input: 0.5,
      output: 1.5,
    })
    // The synced-list storage never persists a price — the view adds it from the override.
    const stored = (await store.get(modelsKey('p_1'))) as StoredModel[]
    expect(stored.length).toBe(2)
    expect(stored.every((entry) => !('pricing' in entry))).toBe(true)
  })

  it.each([
    [{ input: -1, output: 2 }, 'models.m-a.pricing.input'],
    [{ input: 0.5 }, 'models.m-a.pricing.output'],
    [{ input: '1', output: 2 }, 'models.m-a.pricing.input'],
  ])('rejects pricing %j with path %s and leaves the store unchanged', async (pricing, path) => {
    const { service, store } = await syncedWorld()
    const before = await store.get(itemKey('p_1'))
    await expect(service.update('p_1', { models: { 'm-a': { pricing } } })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path,
    })
    expect(await store.get(itemKey('p_1'))).toEqual(before)
  })

  it('an explicit zero is a saved fact — the view carries pricing {input:0, output:0}', async () => {
    const { service } = await syncedWorld()
    await service.update('p_1', { models: { 'm-a': { pricing: { input: 0, output: 0 } } } })
    expect((await service.models('p_1')).items.find((model) => model.id === 'm-a')?.pricing).toEqual({
      input: 0,
      output: 0,
    })
  })
})

describe('custom model pricing (R51/R29)', () => {
  it('addModel accepts a pricing and the 201 view carries it; without one the key stays absent', async () => {
    const { service, store } = providerWorld(fakeFactory({ catalog: CATALOG }))
    await createProvider(service)
    const priced = await service.addModel('p_1', { id: 'my-gw/model-x', pricing: { input: 0.5, output: 1.5 } })
    expect(priced.custom).toBe(true)
    expect(priced.pricing).toEqual({ input: 0.5, output: 1.5 })
    const bare = await service.addModel('p_1', { id: 'my-gw/model-y', contextWindow: 400000 })
    expect(bare).not.toHaveProperty('pricing')
    // Only the carried fields are stored — pricing rides like any override field.
    const record = (await store.get(itemKey('p_1'))) as StoredProvider | null
    expect(record?.models).toEqual({
      'my-gw/model-x': { pricing: { input: 0.5, output: 1.5 } },
      'my-gw/model-y': { contextWindow: 400000 },
    })
  })

  it('an invalid pricing body is INVALID_BODY with the path and stores nothing', async () => {
    const { service, store } = providerWorld(fakeFactory({ catalog: CATALOG }))
    await createProvider(service)
    const before = await store.get(itemKey('p_1'))
    await expect(
      service.addModel('p_1', { id: 'my-gw/model-z', pricing: { input: -1, output: 2 } }),
    ).rejects.toMatchObject({ code: 'INVALID_BODY', path: 'pricing.input' })
    expect(await store.get(itemKey('p_1'))).toEqual(before)
  })
})
