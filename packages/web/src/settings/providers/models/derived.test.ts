/*
 * Model-list derived state (specs/web R63/R65, card C7): tests adapted from
 * Cherry Studio ProviderSettings/ModelList/__tests__/modelListDerivedState.test.ts
 * (AGPL-3.0) against our protocol shapes — group derivation from model ids,
 * capability-filter mapping (kind `chat` reads as the 文本 tab), counts and
 * visibility, plus the complete-map PATCH helpers re-homed from the retired
 * ModelOverrides editor (E17/E18/E26 contract, now E126/E127).
 */
import { describe, expect, it } from 'vitest'
import type { Model, ModelOverride, Provider } from '@infinia/v2-protocol'

import {
  UNGROUPED_MODEL_GROUP_KEY,
  calculateModelListDerivedState,
  getCapabilityModelCounts,
  groupModelEntries,
  matchesCapabilityFilter,
  withGroupEnabled,
  withModelEnabled,
  withoutModelOverride,
} from './derived.js'

const model = (id: string, overrides: Partial<Model> = {}): Model => ({
  id,
  providerId: 'p_1',
  label: id,
  contextWindow: 8192,
  maxOutput: 4096,
  ...overrides,
})

const models: Model[] = [
  model('chat-pro', { label: 'Pro', kind: 'chat' }),
  model('vision-alpha', { label: 'Alpha', kind: 'chat' }),
  model('embedding-alpha', { label: 'Alpha', kind: 'embedding' }),
  model('tooling', { label: 'Gamma', kind: 'chat' }),
  model('ranker', { label: 'Delta', kind: 'rerank' }),
]

describe('model list derived state (specs/web R63, card C7)', () => {
  it('groups models into name-sorted sections with ids sorted inside each group (E123)', () => {
    const entries = groupModelEntries([
      model('openai/gpt-4o'),
      model('deepseek-r2'),
      model('deepseek-v3'),
      model('qwen3'),
    ])

    expect(entries.map(([group]) => group)).toEqual(['deepseek', 'openai', UNGROUPED_MODEL_GROUP_KEY])
    expect(entries[0]?.[1].map((m) => m.id)).toEqual(['deepseek-r2', 'deepseek-v3'])
    expect(entries[1]?.[1].map((m) => m.id)).toEqual(['openai/gpt-4o'])
    expect(entries[2]?.[1].map((m) => m.id)).toEqual(['qwen3'])
  })

  it('derives the group from the first dash segment only when it differs from the whole id', () => {
    const entries = groupModelEntries([model('qwen3-235b'), model('qwen3')])
    expect(entries.map(([group]) => group)).toEqual(['qwen3', UNGROUPED_MODEL_GROUP_KEY])
    expect(entries[0]?.[1].map((m) => m.id)).toEqual(['qwen3-235b'])
    expect(entries[1]?.[1].map((m) => m.id)).toEqual(['qwen3'])
  })

  it('keeps the ungrouped bucket last regardless of name order', () => {
    const entries = groupModelEntries([model('qwen3'), model('aaa-1')])
    expect(entries.map(([group]) => group)).toEqual(['aaa', UNGROUPED_MODEL_GROUP_KEY])
  })

  it('maps the effective kind onto the capability filters (chat reads as text)', () => {
    expect(matchesCapabilityFilter(models[0]!, 'text')).toBe(true)
    expect(matchesCapabilityFilter(models[2]!, 'text')).toBe(false)
    expect(matchesCapabilityFilter(models[2]!, 'embedding')).toBe(true)
    expect(matchesCapabilityFilter(models[4]!, 'rerank')).toBe(true)
    expect(matchesCapabilityFilter(models[0]!, 'all')).toBe(true)
    // An absent kind inherits `chat` (protocol view default).
    expect(matchesCapabilityFilter(model('legacy'), 'text')).toBe(true)
  })

  it('counts every filter over the full list (E124)', () => {
    expect(getCapabilityModelCounts(models)).toEqual({
      all: 5,
      text: 3,
      image: 0,
      embedding: 1,
      audio: 0,
      rerank: 1,
    })
  })

  it('derives filtered models and visibility flags (E124)', () => {
    const state = calculateModelListDerivedState({ models, selectedFilter: 'embedding' })
    expect(state.filteredModels.map((m) => m.id)).toEqual(['embedding-alpha'])
    expect(state.modelCount).toBe(1)
    expect(state.hasVisibleModels).toBe(true)
    expect(state.hasNoModels).toBe(false)

    const empty = calculateModelListDerivedState({ models: [], selectedFilter: 'all' })
    expect(empty.hasNoModels).toBe(true)
    expect(empty.hasVisibleModels).toBe(false)
    expect(empty.modelCount).toBe(0)
  })
})

describe('complete-map PATCH helpers (specs/web R65, card C7; the E17/E18/E26 contract)', () => {
  const provider = (modelOverrides: Record<string, ModelOverride>): Provider => ({
    id: 'p_1',
    providerType: 'openai-compatible',
    name: 'DeepSeek',
    hasApiKey: true,
    models: modelOverrides,
  })

  it('flipping one model keeps every other override intact (E127)', () => {
    const next = withModelEnabled(provider({ 'm-a': { contextWindow: 8192 }, 'm-b': { reasoning: true } }), 'm-b', false)
    expect(next).toEqual({
      'm-a': { contextWindow: 8192 },
      'm-b': { reasoning: true, enabled: false },
    })
  })

  it('enabling a model without an override creates exactly {enabled:true} (E127)', () => {
    const next = withModelEnabled(provider({}), 'm-c', true)
    expect(next).toEqual({ 'm-c': { enabled: true } })
  })

  it('toggling a whole group produces the complete map (E126)', () => {
    const base = provider({ 'm-a': { enabled: false }, 'm-b': { reasoning: true } })
    expect(withGroupEnabled(base, ['m-a', 'm-b'], true)).toEqual({
      'm-a': { enabled: true },
      'm-b': { reasoning: true, enabled: true },
    })
    expect(withGroupEnabled(base, ['m-a', 'm-b'], false)).toEqual({
      'm-a': { enabled: false },
      'm-b': { reasoning: true, enabled: false },
    })
  })

  it('dropping an override keeps the remaining complete map; the last one drops to {} (E18/E26)', () => {
    expect(withoutModelOverride(provider({ 'm-a': { contextWindow: 8192 }, 'm-b': { reasoning: true } }), 'm-a')).toEqual({
      'm-b': { reasoning: true },
    })
    expect(withoutModelOverride(provider({ 'm-a': { contextWindow: 8192 } }), 'm-a')).toEqual({})
  })

  it('helpers never mutate the stored provider', () => {
    const base = provider({ 'm-a': { contextWindow: 8192 } })
    withModelEnabled(base, 'm-a', false)
    withoutModelOverride(base, 'm-a')
    expect(base.models).toEqual({ 'm-a': { contextWindow: 8192 } })
  })
})
