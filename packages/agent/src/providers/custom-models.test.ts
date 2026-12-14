import { describe, expect, it } from 'vitest'

import type { StoredProvider } from './keys.js'
import { modelsKey } from './keys.js'
import { createProvider, fakeFactory, frozen, providerWorld, seedDefaultModel } from './testing.js'

/*
 * Custom models (S-06 R28〔2026-12-05 补, card C12〕; HTTP S-15 R51): an
 * override-only id becomes a visible, routable `Model` view with
 * `custom: true` — no new storage shape. Examples E64–E68.
 */

const CATALOG = [
  { id: 'gpt-4o', contextWindow: 128000, maxOutput: 16384 },
  { id: 'claude-sonnet-4-5', contextWindow: 200000, maxOutput: 64000 },
]

/** A world whose upstream listing can be swapped between syncs. */
function rewritableWorld(): ReturnType<typeof providerWorld> {
  return providerWorld(fakeFactory({ catalog: CATALOG, listings: [{ id: 'm-b' }] }))
}

describe('custom model views (R28/E64)', () => {
  it('an override-only id becomes a custom:true view in GET /providers/:id/models', async () => {
    const { service } = providerWorld(fakeFactory({ catalog: CATALOG, listings: [{ id: 'm-b' }, { id: 'm-c' }] }))
    await createProvider(service)
    await service.syncModels('p_1')
    await service.update('p_1', {
      models: { 'm-x': { displayName: '我的模型' }, 'm-b': { reasoning: true } },
    })
    const page = await service.models('p_1')
    const custom = page.items.find((model) => model.id === 'm-x')
    expect(custom).toEqual({
      id: 'm-x',
      providerId: 'p_1',
      label: '我的模型',
      contextWindow: 32768, // catalog miss + no pinned window → the conservative default (E64)
      maxOutput: 4096,
      contextWindowIsDefault: true,
      enabled: true,
      kind: 'chat',
      custom: true,
    })
    // A synced id with an override never carries the flag.
    const synced = page.items.find((model) => model.id === 'm-b')
    expect(synced?.custom).toBeUndefined()
    // The override-pinned window is the user's number — no default flag.
    await service.update('p_1', { models: { 'm-x': { contextWindow: 400000 } } })
    const pinned = (await service.models('p_1')).items.find((model) => model.id === 'm-x')
    expect(pinned).toMatchObject({ contextWindow: 400000 })
    expect(pinned?.contextWindowIsDefault).toBeUndefined()
    expect(frozen(page)).not.toContain('"custom":false')
  })

  it('custom models ride GET /models and a disabled custom model drops out of it only (E64)', async () => {
    const { service } = providerWorld(fakeFactory({ catalog: CATALOG }))
    await createProvider(service)
    await service.update('p_1', { models: { 'm-x': { kind: 'embedding', enabled: false } } })
    expect((await service.listAllModels()).items.map((model) => model.id)).toEqual([])
    expect((await service.models('p_1')).items).toEqual([
      {
        id: 'm-x',
        providerId: 'p_1',
        label: 'm-x',
        contextWindow: 32768,
        maxOutput: 4096,
        contextWindowIsDefault: true,
        enabled: false,
        kind: 'embedding', // R25 chain: the override kind wins
        custom: true,
      },
    ])
    // Re-enabled: it re-enters the global list.
    await service.update('p_1', { models: { 'm-x': { enabled: true } } })
    expect((await service.listAllModels()).items.map((model) => model.id)).toEqual(['m-x'])
  })

  it('custom views ride the sync responses while their overrides survive (E66)', async () => {
    const { service, factory } = rewritableWorld()
    await createProvider(service)
    await service.syncModels('p_1')
    await service.update('p_1', { models: { 'm-x': { contextWindow: 400000 } } })
    // The upstream starts listing m-d: the preview never counts the custom
    // id as missing, and m-d is the only addition (E66).
    factory.listModels = async () => [{ id: 'm-b' }, { id: 'm-d' }]
    const preview = await service.previewModels('p_1')
    expect(preview.missing.map((model) => model.id)).toEqual([])
    expect(preview.added.map((model) => model.id)).toEqual(['m-d'])
    expect(preview.unchanged).toEqual(['m-b'])
    // Wholesale sync replaces the list but never touches the override map;
    // the custom view rides the response.
    const wholesale = await service.syncModels('p_1')
    expect(wholesale.items.map((model) => [model.id, model.custom ?? false])).toEqual([
      ['m-b', false],
      ['m-d', false],
      ['m-x', true],
    ])
    // The selective apply keeps the custom override as well (it can never be
    // a dropped "missing" id — that domain is the synced list only).
    const selective = await service.syncModels('p_1', { add: [], keep: [] })
    expect(selective.items.map((model) => model.id)).toEqual(['m-b', 'm-d', 'm-x'])
    expect(selective.items.find((model) => model.id === 'm-x')?.custom).toBe(true)
  })

  it('a custom id the upstream starts listing becomes a synced entry without the flag (E66)', async () => {
    const { service, factory } = rewritableWorld()
    await createProvider(service)
    await service.update('p_1', { models: { 'm-x': { contextWindow: 400000 } } })
    factory.listModels = async () => [{ id: 'm-b' }, { id: 'm-x' }]
    const applied = await service.syncModels('p_1', { add: ['m-x'], keep: [] })
    const synced = applied.items.find((model) => model.id === 'm-x')
    expect(synced).toBeDefined()
    expect(synced?.custom).toBeUndefined()
    // The override survives the transition; the view is now the stored
    // (catalog-miss) entry — no longer derived from the override.
    const view = (await service.models('p_1')).items.find((model) => model.id === 'm-x')
    expect(view).toMatchObject({ contextWindow: 32768, contextWindowIsDefault: true })
  })
})

describe('resolveChat routes custom ids (R28/E65)', () => {
  it('a custom id routes to the provider holding the override, same precedence as synced ids', async () => {
    const { service, factory, store } = providerWorld(fakeFactory({ catalog: CATALOG }))
    await createProvider(service, { name: 'First' })
    await createProvider(service, { name: 'Holder', providerType: 'anthropic' })
    await service.update('p_2', { models: { 'm-x': { contextWindow: 400000, reasoning: true } } })
    await seedDefaultModel(store, 'm-x')
    const resolved = await service.resolveChat(null)
    if ('error' in resolved) throw new Error(`expected a resolution: ${resolved.message}`)
    expect(resolved.providerId).toBe('p_2')
    expect(resolved.modelId).toBe('m-x')
    expect(resolved.contextWindow).toBe(400000)
    expect(resolved.reasoning).toBe(true)
    expect(resolved.maxOutput).toBe(4096)
    expect(factory.configs[0]?.model).toBe('m-x')
  })

  it('a disabled custom id is not served (R48 short circuit)', async () => {
    const { service, store } = providerWorld(fakeFactory({ catalog: CATALOG }))
    await createProvider(service)
    await service.update('p_1', { models: { 'm-x': { enabled: false } } })
    await seedDefaultModel(store, 'm-x')
    const resolved = await service.resolveChat(null)
    expect('error' in resolved && resolved.error).toBe('UNPROCESSABLE_NO_MODEL')
    if ('error' in resolved) expect(resolved.message).toContain('disabled')
  })

  it('an id absent from every list keeps the pre-R28 fallback', async () => {
    const { service, store } = providerWorld(fakeFactory({ catalog: CATALOG }))
    await createProvider(service)
    await seedDefaultModel(store, 'nowhere-id')
    const resolved = await service.resolveChat(null)
    if ('error' in resolved) throw new Error(`expected a resolution: ${resolved.message}`)
    expect(resolved.providerId).toBe('p_1')
  })
})

describe('POST /providers/:id/models — addModel (R51/E67)', () => {
  it('creates the override and answers 201 with the custom:true view (E67)', async () => {
    const { service, store } = providerWorld(fakeFactory({ catalog: CATALOG }))
    await createProvider(service)
    const view = await service.addModel('p_1', {
      id: 'my-gw/model-x',
      kind: 'chat',
      displayName: 'X',
      contextWindow: 1000000,
      maxOutput: 32000,
    })
    expect(view).toEqual({
      id: 'my-gw/model-x',
      providerId: 'p_1',
      label: 'X',
      contextWindow: 1000000,
      maxOutput: 32000,
      enabled: true,
      kind: 'chat',
      custom: true,
    })
    expect(view.contextWindowIsDefault).toBeUndefined()
    // Only the carried fields are stored; the synced list key is untouched.
    const record = (await store.get('providers/item/p_1')) as StoredProvider | null
    expect(record?.models).toEqual({
      'my-gw/model-x': { kind: 'chat', displayName: 'X', contextWindow: 1000000, maxOutput: 32000 },
    })
    expect(await store.get(modelsKey('p_1'))).toBeNull()
  })

  it('trims the id and rejects duplicates with MODEL_ALREADY_EXISTS (E67)', async () => {
    const { service } = providerWorld(fakeFactory({ catalog: CATALOG, listings: [{ id: 'm-b' }] }))
    await createProvider(service)
    await service.syncModels('p_1')
    await service.addModel('p_1', { id: '  trimmed-id  ' })
    expect((await service.models('p_1')).items.map((model) => model.id)).toContain('trimmed-id')
    await expect(service.addModel('p_1', { id: 'trimmed-id' })).rejects.toMatchObject({
      code: 'MODEL_ALREADY_EXISTS',
    })
    await expect(service.addModel('p_1', { id: 'm-b' })).rejects.toMatchObject({
      code: 'MODEL_ALREADY_EXISTS',
    })
  })

  it('validates the body (INVALID_BODY with the path) and the provider id', async () => {
    const { service } = providerWorld()
    await expect(service.addModel('p_1', { id: 'bad id' })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'id',
    })
    await expect(service.addModel('p_1', { id: 'x', surprise: 1 })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'surprise',
    })
    await expect(service.addModel('p_1', { id: 'x', contextWindow: 0 })).rejects.toMatchObject({
      code: 'INVALID_BODY',
    })
    await expect(service.addModel('p_missing', { id: 'x' })).rejects.toMatchObject({
      code: 'PROVIDER_NOT_FOUND',
    })
  })
})

describe('DELETE /providers/:id/models/:modelId — removeModel (R51/E68)', () => {
  it('deletes a custom override; the last one stores models as absent (E68)', async () => {
    const { service, store } = providerWorld(fakeFactory({ catalog: CATALOG }))
    await createProvider(service)
    await service.addModel('p_1', { id: 'm-x', contextWindow: 400000 })
    await service.removeModel('p_1', 'm-x')
    const record = (await store.get('providers/item/p_1')) as StoredProvider | null
    expect(record?.models).toBeUndefined()
    expect((await service.models('p_1')).items.map((model) => model.id)).not.toContain('m-x')
  })

  it('keeps other overrides and refuses synced or unknown ids with MODEL_NOT_FOUND (E68)', async () => {
    const { service, store } = providerWorld(fakeFactory({ catalog: CATALOG, listings: [{ id: 'm-b' }] }))
    await createProvider(service)
    await service.syncModels('p_1')
    await service.update('p_1', { models: { 'm-x': { contextWindow: 400000 }, 'm-b': { reasoning: true } } })
    await expect(service.removeModel('p_1', 'm-b')).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' })
    await expect(service.removeModel('p_1', 'm-zz')).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' })
    const record = (await store.get('providers/item/p_1')) as StoredProvider | null
    expect(record?.models).toEqual({ 'm-x': { contextWindow: 400000 }, 'm-b': { reasoning: true } })
    await expect(service.removeModel('p_missing', 'm-x')).rejects.toMatchObject({
      code: 'PROVIDER_NOT_FOUND',
    })
  })
})
