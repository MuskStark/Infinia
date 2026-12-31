// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see third_party/port-manifest.json); MODIFIED: remapped to the Infinia service rig (fake factory + store) and protocol shapes — the presetModelId-only-missing distinction has no counterpart (every stored entry can go missing), so the diff/dedupe/override-view cases were rewritten over StoredModel fixtures; the service-level preview-without-persistence, no-catalog-fallback (E60), add/keep selection (E53) and untouched wholesale path (E55) cases are new Infinia tests from the spec examples.
import { describe, expect, it } from 'vitest'

import type { ModelOverride } from '@infinia/v2-protocol'

import { modelsKey } from './keys.js'
import type { StoredModel } from './keys.js'
import { ProviderError } from './errors.js'
import { createProvider, fakeFactory, providerWorld } from './testing.js'

import { buildSyncPreview, droppedMissingIds, selectiveSyncListOf } from './sync-preview.js'

/**
 * Sync preview and selective apply (S-15 R49, S-06 R26〔2026-12-05 补, card
 * C9〕). The diff-builder tests are adapted from Cherry Studio
 * `buildModelListSyncPreview.test.ts` (AGPL-3.0): upstream↔stored diff with
 * dedupe and override-aware views; ours answers bare `Model`s plus the
 * `unchanged` id list and asserts nothing is persisted. The service tests
 * cover the HTTP-visible behaviour: preview without persistence, no catalog
 * fallback (E60), the add/keep selection (E53) and the untouched default
 * path (E55).
 */

const SECRET = 'sk-super-secret-1234'

const CATALOG = [
  { id: 'm-b', contextWindow: 128000, maxOutput: 16384 },
  { id: 'm-d', contextWindow: 65536, maxOutput: 8192 },
]

/** Stored-list fixture — plain entries so `store.set` accepts them (no optional-prop undefined). */
const STORED: { id: string; label: string; contextWindow: number; maxOutput: number }[] = [
  { id: 'm-a', label: 'A', contextWindow: 8192, maxOutput: 2048 },
  { id: 'm-b', label: 'B', contextWindow: 128000, maxOutput: 16384 },
]

const UPSTREAM = [{ id: 'm-b' }, { id: 'm-c' }, { id: 'm-c' }, { id: 'm-d' }]

describe('buildSyncPreview (S-06 R26/E59, adapted from Cherry buildModelListSyncPreview.test.ts)', () => {
  it('partitions upstream vs stored into added/missing/unchanged, deduping the upstream by id', () => {
    const preview = buildSyncPreview({ catalog: CATALOG, providerId: 'p_1', stored: STORED, upstream: UPSTREAM })
    expect(preview.added.map((model) => model.id)).toEqual(['m-c', 'm-d'])
    expect(preview.missing.map((model) => model.id)).toEqual(['m-a'])
    expect(preview.unchanged).toEqual(['m-b'])
  })

  it('carries the override facts on the views: a disabled stored model reports enabled:false in missing', () => {
    const overrides: Record<string, ModelOverride> = { 'm-a': { enabled: false } }
    const preview = buildSyncPreview({ catalog: CATALOG, providerId: 'p_1', stored: STORED, upstream: UPSTREAM, overrides })
    expect(preview.missing[0]).toMatchObject({ id: 'm-a', enabled: false, contextWindow: 8192 })
    // Added entries are fresh catalog-limited views (R48: enabled + kind ride).
    // m-c is catalog-unknown (conservative default + flag), m-d is catalog-known.
    expect(preview.added[0]).toMatchObject({ id: 'm-c', enabled: true, kind: 'chat', contextWindow: 32768, maxOutput: 4096, contextWindowIsDefault: true })
    expect(preview.added[1]).toMatchObject({ id: 'm-d', contextWindow: 65536 })
  })

  it('answers empty sections when both sides agree', () => {
    const preview = buildSyncPreview({ catalog: CATALOG, providerId: 'p_1', stored: STORED, upstream: [{ id: 'm-a' }, { id: 'm-b' }] })
    expect(preview).toEqual({ added: [], missing: [], unchanged: ['m-a', 'm-b'] })
  })
})

describe('selectiveSyncListOf / droppedMissingIds (S-15 R49/E53)', () => {
  it('writes fresh upstream entries for unchanged + add-selected ids and keeps the selected stored entries verbatim', () => {
    const next = selectiveSyncListOf({ catalog: CATALOG, stored: STORED, upstream: UPSTREAM, add: ['m-d'], keep: ['m-a'] })
    expect(next.map((entry) => entry.id)).toEqual(['m-a', 'm-b', 'm-d'])
    // The kept missing entry keeps its stored numbers verbatim.
    expect(next.find((entry) => entry.id === 'm-a')).toEqual(STORED[0])
    // The unchanged entry is refreshed from the upstream listing + catalog.
    expect(next.find((entry) => entry.id === 'm-b')).toMatchObject({ id: 'm-b', contextWindow: 128000 })
    expect(next.find((entry) => entry.id === 'm-d')).toMatchObject({ id: 'm-d', contextWindow: 65536 })
  })

  it('absent add adds every added id; absent keep drops every missing id', () => {
    expect(selectiveSyncListOf({ catalog: CATALOG, stored: STORED, upstream: UPSTREAM }).map((entry) => entry.id)).toEqual(['m-b', 'm-c', 'm-d'])
    expect(droppedMissingIds(STORED, UPSTREAM)).toEqual(new Set(['m-a']))
    expect(droppedMissingIds(STORED, UPSTREAM, ['m-a'])).toEqual(new Set())
    // A keep id that is not actually missing is ignored: m-b is unchanged, m-a still drops.
    expect(droppedMissingIds(STORED, UPSTREAM, ['m-b'])).toEqual(new Set(['m-a']))
  })
})

describe('ProviderService.previewModels (S-15 R49)', () => {
  it('answers the diff without persisting anything', async () => {
    const { service, store, factory } = providerWorld(fakeFactory({ catalog: CATALOG, listings: UPSTREAM }))
    await createProvider(service)
    await store.set(modelsKey('p_1'), STORED)
    await service.update('p_1', { models: { 'm-a': { enabled: false } } })
    const before = await store.get(modelsKey('p_1'))
    const recordBefore = await store.get('providers/item/p_1')
    const preview = await service.previewModels('p_1')
    expect(preview.added.map((model) => model.id)).toEqual(['m-c', 'm-d'])
    expect(preview.missing.map((model) => model.id)).toEqual(['m-a'])
    expect(preview.unchanged).toEqual(['m-b'])
    expect(await store.get(modelsKey('p_1'))).toEqual(before) // storage byte-identical
    expect(await store.get('providers/item/p_1')).toEqual(recordBefore)
    expect(await service.models('p_1')).toEqual({
      items: [
        { id: 'm-a', providerId: 'p_1', label: 'A', contextWindow: 8192, maxOutput: 2048, enabled: false, kind: 'chat' },
        { id: 'm-b', providerId: 'p_1', label: 'B', contextWindow: 128000, maxOutput: 16384, enabled: true, kind: 'chat' },
      ],
      nextCursor: null,
    })
    expect(factory.connections).toHaveLength(1)
  })

  it('runs the upstream listing path, not the catalog fallback (E60: no capability → 502)', async () => {
    const { service } = providerWorld(fakeFactory({ catalog: CATALOG }))
    await createProvider(service)
    const error = await service.previewModels('p_1').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ProviderError)
    expect(error).toMatchObject({ code: 'UPSTREAM_PROVIDER_FAILED' })
  })

  it('a provider without a stored key answers UPSTREAM_PROVIDER_FAILED too', async () => {
    const { service } = providerWorld(fakeFactory({ catalog: CATALOG, listings: UPSTREAM }))
    await createProvider(service, { apiKey: undefined })
    await expect(service.previewModels('p_1')).rejects.toMatchObject({ code: 'UPSTREAM_PROVIDER_FAILED' })
  })

  it('an upstream listing failure keeps the classified code with the key redacted', async () => {
    const failing = fakeFactory({ listings: [] })
    const { service } = providerWorld({
      ...failing,
      listModels: async () => {
        throw new Error(`401 Unauthorized for ${SECRET}`)
      },
    })
    await createProvider(service)
    const error = await service.previewModels('p_1').catch((e: unknown) => e)
    expect(error).toMatchObject({ code: 'UPSTREAM_PROVIDER_FAILED' })
    expect((error as Error).message).not.toContain(SECRET)
  })

  it('an unknown id throws PROVIDER_NOT_FOUND', async () => {
    const { service } = providerWorld()
    await expect(service.previewModels('p_missing')).rejects.toMatchObject({ code: 'PROVIDER_NOT_FOUND' })
  })
})

describe('ProviderService.syncModels with a selection (S-15 R49/E53)', () => {
  it('honours add/keep: kept missing entries survive with their overrides, dropped ones lose both', async () => {
    const { service, store, factory } = providerWorld(fakeFactory({ catalog: CATALOG, listings: UPSTREAM }))
    await createProvider(service)
    await store.set(modelsKey('p_1'), STORED)
    // R29〔2026-12-26 补〕: the pricing override is preserved like every other
    // override field, and the kept view carries it.
    await service.update('p_1', { models: { 'm-a': { enabled: false, reasoning: true, pricing: { input: 0.5, output: 1.5 } } } })
    const page = await service.syncModels('p_1', { add: ['m-c'], keep: ['m-a'] })
    expect(page.items.map((model) => model.id)).toEqual(['m-a', 'm-b', 'm-c'])
    // The kept entry is the stored one, verbatim.
    expect(page.items.find((model) => model.id === 'm-a')).toMatchObject({
      contextWindow: 8192,
      enabled: false,
      pricing: { input: 0.5, output: 1.5 },
    })
    const kept = (await store.get(modelsKey('p_1'))) as StoredModel[]
    expect(kept.find((entry) => entry.id === 'm-a')).toEqual(STORED[0])
    // The override survives (preserved unless unkept), the source is upstream.
    const record = (await store.get('providers/item/p_1')) as { models?: Record<string, ModelOverride> }
    expect(record.models?.['m-a']).toEqual({ enabled: false, reasoning: true, pricing: { input: 0.5, output: 1.5 } })
    await expect(service.models('p_1')).resolves.toMatchObject({ items: page.items })
  })

  it('an unkept missing model is removed from the list and its override entry is deleted with it', async () => {
    const { service, store } = providerWorld(fakeFactory({ catalog: CATALOG, listings: UPSTREAM }))
    await createProvider(service)
    await store.set(modelsKey('p_1'), STORED)
    await service.update('p_1', { models: { 'm-a': { enabled: false } } })
    const page = await service.syncModels('p_1', { add: ['m-c'] })
    expect(page.items.map((model) => model.id)).toEqual(['m-b', 'm-c'])
    const record = (await store.get('providers/item/p_1')) as { models?: Record<string, ModelOverride> }
    expect(record.models?.['m-a']).toBeUndefined()
  })

  it('re-fetches the upstream listing on apply (no preview cache — the simpler contract)', async () => {
    const { service, factory } = providerWorld(fakeFactory({ catalog: CATALOG, listings: UPSTREAM }))
    await createProvider(service)
    await service.previewModels('p_1')
    expect(factory.connections).toHaveLength(1)
    await service.syncModels('p_1', { add: [], keep: [] })
    expect(factory.connections).toHaveLength(2) // apply fetched again
  })

  it('an invalid selection body is INVALID_BODY and a selection without capability is UPSTREAM_PROVIDER_FAILED (E60/E54)', async () => {
    const { service, store } = providerWorld(fakeFactory({ catalog: CATALOG }))
    await createProvider(service)
    await store.set(modelsKey('p_1'), STORED)
    await expect(service.syncModels('p_1', { add: 'm-c' })).rejects.toMatchObject({ code: 'INVALID_BODY' })
    await expect(service.syncModels('p_1', { add: [], surprise: 1 })).rejects.toMatchObject({ code: 'INVALID_BODY' })
    await expect(service.syncModels('p_1', { keep: ['m-a'] })).rejects.toMatchObject({ code: 'UPSTREAM_PROVIDER_FAILED' })
    // Nothing was written by the failed calls.
    expect(await store.get(modelsKey('p_1'))).toEqual(STORED)
  })

  it('an upstream failure during a selected apply leaves the stored list untouched', async () => {
    const failing = fakeFactory({ catalog: CATALOG, listings: [] })
    const { service, store } = providerWorld({
      ...failing,
      listModels: async () => {
        throw new Error('endpoint unreachable')
      },
    })
    await createProvider(service)
    await store.set(modelsKey('p_1'), STORED)
    await expect(service.syncModels('p_1', { add: [], keep: [] })).rejects.toMatchObject({ code: 'UPSTREAM_PROVIDER_FAILED' })
    expect(await store.get(modelsKey('p_1'))).toEqual(STORED)
  })

  it('an absent body keeps the wholesale replace and never touches overrides (E55)', async () => {
    const { service, store } = providerWorld(fakeFactory({ catalog: CATALOG, listings: UPSTREAM }))
    await createProvider(service)
    await store.set(modelsKey('p_1'), STORED)
    await service.update('p_1', { models: { 'm-a': { enabled: false, pricing: { input: 2, output: 8 } } } })
    const page = await service.syncModels('p_1')
    // R28〔2026-12-05 补, card C12〕: the wholesale replace drops m-a from the
    // synced list but leaves its override entry alone — so m-a re-appears at
    // the end of the response as a custom:true view (override-only id).
    expect(page.items.map((model) => model.id)).toEqual(['m-b', 'm-c', 'm-d', 'm-a'])
    expect(page.items.find((model) => model.id === 'm-a')?.custom).toBe(true)
    // R29〔2026-12-26 补〕: the surviving override's pricing rides the view.
    expect(page.items.find((model) => model.id === 'm-a')?.pricing).toEqual({ input: 2, output: 8 })
    const record = (await store.get('providers/item/p_1')) as { models?: Record<string, ModelOverride> }
    expect(record.models?.['m-a']).toEqual({ enabled: false, pricing: { input: 2, output: 8 } })
    await expect(service.models('p_1')).resolves.toMatchObject({ items: page.items })
  })
})
