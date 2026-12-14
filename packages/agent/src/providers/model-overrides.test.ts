import { describe, expect, it } from 'vitest'

import { JsonValueSchema } from '@infinia/v2-protocol'

import { itemKey, PROVIDER_MODELS_SOURCE_PREFIX, modelsKey, secretKey } from './keys.js'
import { effectiveModel, effectiveModelsOf, resolveCompatFor } from './model-overrides.js'
import type { EffectiveModel, ProviderOverrides } from './model-overrides.js'
import { createProvider, providerWorld, seedDefaultModel } from './testing.js'
import type { ModelCatalog } from '../context/index.js'

/**
 * Per-model overrides — the first slice of the config rule chain
 * (S-06 R22〔2026-12-04 补〕, E49/E50; S-15 R43): effective facts =
 * override ?? bundled catalog ?? conservative defaults, an explicit
 * `reasoning: false` beats a `true` catalog flag, and `resolveChat`
 * returns the effective values (facts, compat, default effort).
 */

const CATALOG: ModelCatalog = [
  { id: 'm-1', contextWindow: 128_000, maxOutput: 16_384, reasoning: true },
  { id: 'm-2', contextWindow: 8_000, maxOutput: 2_000 },
]

describe('effectiveModel (R22/E49)', () => {
  it('the override wins over the catalog, the catalog over the defaults', () => {
    expect(effectiveModel(CATALOG, 'm-1', { models: { 'm-1': { contextWindow: 400_000 } } })).toEqual({
      contextWindow: 400_000,
      maxOutput: 16_384,
      reasoning: true,
      compat: [],
      kind: 'chat', // R25〔2026-12-04 补〕: the effective kind is always resolved.
    })
    // E49: displayName rides on the override, never in the facts.
    expect(effectiveModel(CATALOG, 'm-1', { models: { 'm-1': { maxOutput: 8_192, displayName: 'X' } } })).toEqual({
      contextWindow: 128_000,
      maxOutput: 8_192,
      reasoning: true,
      compat: [],
      kind: 'chat',
    })
  })

  it('an explicit reasoning:false beats a true catalog flag', () => {
    const model = effectiveModel(CATALOG, 'm-1', { models: { 'm-1': { reasoning: false } } })
    expect(model.reasoning).toBe(false)
    expect(model.contextWindow).toBe(128_000)
  })

  it('a model outside the catalog falls through to the conservative defaults', () => {
    expect(effectiveModel(CATALOG, 'm-x', {})).toEqual({
      contextWindow: 32_768,
      maxOutput: 4_096,
      reasoning: false,
      compat: [],
      kind: 'chat',
    })
    expect(effectiveModel(CATALOG, 'm-x', { models: { 'm-x': { maxOutput: 8_192 } } })).toEqual({
      contextWindow: 32_768,
      maxOutput: 8_192,
      reasoning: false,
      compat: [],
      kind: 'chat',
    })
    // A catalog entry without the R13 flag defaults reasoning to false.
    expect(effectiveModel(CATALOG, 'm-2', {}).reasoning).toBe(false)
  })

  it('carries the default effort and the compat rules of the override', () => {
    const model: EffectiveModel = effectiveModel(CATALOG, 'm-1', {
      models: { 'm-1': { reasoningEffort: 'high', compat: ['drop_reasoning_effort', 'temperature_one'] } },
    })
    expect(model.reasoningEffort).toBe('high')
    expect(model.compat).toEqual(['drop_reasoning_effort', 'temperature_one'])
    // No override → no default effort, empty compat.
    expect(effectiveModel(CATALOG, 'm-1', {}).reasoningEffort).toBeUndefined()
  })
})

describe('resolveCompatFor (R22)', () => {
  it("returns the model's override rules, [] when there is none", () => {
    const provider: ProviderOverrides = { models: { 'm-1': { compat: ['temperature_one'] } } }
    expect(resolveCompatFor(provider, 'm-1')).toEqual(['temperature_one'])
    expect(resolveCompatFor(provider, 'other')).toEqual([])
    expect(resolveCompatFor({}, 'm-1')).toEqual([])
    expect(resolveCompatFor({ models: {} }, 'm-1')).toEqual([])
  })
})

describe('effectiveModelsOf (R43 summary)', () => {
  it('summarizes exactly the overridden ids with concrete facts', () => {
    const summary = effectiveModelsOf(CATALOG, {
      models: { 'm-1': { reasoning: false }, 'm-x': { contextWindow: 400_000 } },
    })
    expect(summary).toEqual({
      'm-1': { contextWindow: 128_000, maxOutput: 16_384, reasoning: false },
      'm-x': { contextWindow: 400_000, maxOutput: 4_096, reasoning: false },
    })
    expect(effectiveModelsOf(CATALOG, {})).toEqual({})
  })
})

describe('ProviderService with per-model overrides (R22/E50)', () => {
  it('resolveChat returns the effective facts, compat and default effort', async () => {
    const { service } = providerWorld()
    await createProvider(service, {
      models: {
        'vendor/model-x': {
          contextWindow: 400_000,
          reasoning: true,
          reasoningEffort: 'high',
          compat: ['drop_reasoning_effort'],
        },
      },
    })
    const resolved = await service.resolveChat('vendor/model-x')
    if ('error' in resolved) throw new Error(`expected a resolution: ${resolved.message}`)
    // The override window beats the catalog miss (→ otherwise the 32768 default).
    expect(resolved.contextWindow).toBe(400_000)
    expect(resolved.maxOutput).toBe(4_096)
    expect(resolved.reasoning).toBe(true)
    expect(resolved.reasoningEffort).toBe('high')
    expect(resolved.compat).toEqual(['drop_reasoning_effort'])
  })

  it('a model without an override resolves empty compat and no default effort', async () => {
    const { service, store } = providerWorld()
    await createProvider(service, { models: { 'vendor/model-x': { compat: ['temperature_one'] } } })
    await seedDefaultModel(store, 'vendor/plain')
    const resolved = await service.resolveChat(null)
    if ('error' in resolved) throw new Error(`expected a resolution: ${resolved.message}`)
    expect(resolved.compat).toEqual([])
    expect(resolved.reasoningEffort).toBeUndefined()
    expect(resolved.reasoning).toBe(false)
  })

  it('the provider resource view carries models plus the effectiveModels summary', async () => {
    const { service } = providerWorld()
    await createProvider(service, { models: { 'm-1': { reasoning: false } } })
    const view = await service.update('p_1', {})
    expect(view.models).toEqual({ 'm-1': { reasoning: false } })
    expect(view.effectiveModels).toEqual({ 'm-1': { contextWindow: 32_768, maxOutput: 4_096, reasoning: false } })
  })

  it('PATCH replaces models wholesale; omitting keeps them (R43)', async () => {
    const { service } = providerWorld()
    await createProvider(service, { models: { 'm-1': { reasoning: false }, 'm-2': { maxOutput: 1_024 } } })
    const replaced = await service.update('p_1', { models: { 'm-2': { reasoningEffort: 'low' } } })
    expect(replaced.models).toEqual({ 'm-2': { reasoningEffort: 'low' } })
    const kept = await service.update('p_1', { name: 'Renamed' })
    expect(kept.models).toEqual({ 'm-2': { reasoningEffort: 'low' } })
    const cleared = await service.update('p_1', { models: {} })
    expect(cleared.models).toBeUndefined()
    expect(cleared.effectiveModels).toEqual({})
  })

  it('an old stored record without models parses unchanged (R43)', async () => {
    const { service, store, factory } = providerWorld()
    // A record written before the field existed — no `models` key at all.
    await store.set(
      itemKey('p_old'),
      JsonValueSchema.parse({ id: 'p_old', providerType: 'anthropic', name: 'Legacy' }),
    )
    await store.set(secretKey('p_old'), JsonValueSchema.parse({ apiKey: 'sk-legacy-9999' }))
    await store.set(modelsKey('p_old'), JsonValueSchema.parse([{ id: 'claude-x', label: 'claude-x', contextWindow: 200_000, maxOutput: 64_000 }]))
    await store.set(`${PROVIDER_MODELS_SOURCE_PREFIX}p_old`, JsonValueSchema.parse({ source: 'seed' }))
    const listed = await service.list()
    expect(listed.items.map((provider) => provider.id)).toEqual(['p_old'])
    const view = listed.items[0]
    expect(view?.models).toBeUndefined()
    expect(view?.effectiveModels).toEqual({})
    // Resolution over the legacy record still works; this world has no
    // catalog, so the conservative default is the effective window (R22).
    const resolved = await service.resolveChat('claude-x')
    if ('error' in resolved) throw new Error(`expected a resolution: ${resolved.message}`)
    expect(resolved.providerId).toBe('p_old')
    expect(resolved.contextWindow).toBe(32_768)
    expect(resolved.compat).toEqual([])
    expect(factory.configs.at(-1)?.model).toBe('claude-x')
  })
})
