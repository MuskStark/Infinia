/*
 * Filter modes and the enabled-first stable partition (specs/web/SPEC.md
 * R46/R47, card C1). Partition adapted from Cherry Studio
 * `ProviderList.tsx` L151–170 (AGPL-3.0; see third_party/port-manifest.json).
 */
import { describe, expect, it } from 'vitest'
import type { Provider } from '@infinia/v2-protocol'

import { isProviderEnabled, matchesFilterMode, partitionEnabledFirst, visibleProviders } from './partition.js'

function provider(id: string, enabled?: boolean, name = id): Provider {
  return { id, name, enabled, providerType: 'openai-compatible', hasApiKey: true }
}

describe('isProviderEnabled (specs/web R47, S-06 R48 default)', () => {
  it('reads an absent enabled flag as enabled', () => {
    expect(isProviderEnabled(provider('p_1'))).toBe(true)
    expect(isProviderEnabled(provider('p_2', true))).toBe(true)
    expect(isProviderEnabled(provider('p_3', false))).toBe(false)
  })
})

describe('partitionEnabledFirst (specs/web R47 / E78)', () => {
  it('moves disabled providers below enabled ones, each side order-stable', () => {
    const x = provider('p_x', false)
    const a = provider('p_a', true)
    const b = provider('p_b', true)
    const y = provider('p_y', false)
    expect(partitionEnabledFirst([x, a, b, y]).map((p) => p.id)).toEqual(['p_a', 'p_b', 'p_x', 'p_y'])
  })

  it('keeps an all-enabled list untouched', () => {
    const a = provider('p_a', true)
    const b = provider('p_b', true)
    expect(partitionEnabledFirst([a, b])).toEqual([a, b])
  })
})

describe('matchesFilterMode (specs/web R46)', () => {
  it('filters enabled / disabled / all (E77)', () => {
    const on = provider('p_on', true)
    const off = provider('p_off', false)
    expect(matchesFilterMode(on, 'enabled')).toBe(true)
    expect(matchesFilterMode(off, 'enabled')).toBe(false)
    expect(matchesFilterMode(on, 'disabled')).toBe(false)
    expect(matchesFilterMode(off, 'disabled')).toBe(true)
    expect(matchesFilterMode(on, 'all')).toBe(true)
    expect(matchesFilterMode(off, 'all')).toBe(true)
  })
})

describe('visibleProviders (specs/web R45/R46/R47)', () => {
  const list = [provider('p_x', false, 'Legacy'), provider('p_a', true, 'Anthropic'), provider('p_b', false, 'Beep')]

  it('applies filter, search and partition in order', () => {
    // 全部 + no query → enabled first.
    expect(
      visibleProviders(list, { filterMode: 'all', keywords: [] }).map((p) => p.id),
    ).toEqual(['p_a', 'p_x', 'p_b'])
    // 已启用 drops the disabled rows.
    expect(
      visibleProviders(list, { filterMode: 'enabled', keywords: [] }).map((p) => p.id),
    ).toEqual(['p_a'])
    // 已禁用 keeps only disabled rows, still after any enabled hit.
    expect(
      visibleProviders(list, { filterMode: 'disabled', keywords: [] }).map((p) => p.id),
    ).toEqual(['p_x', 'p_b'])
  })

  it('searches by name through the keywords and keeps the partition (E76)', () => {
    expect(
      visibleProviders(list, { filterMode: 'all', keywords: ['beep'] }).map((p) => p.id),
    ).toEqual(['p_b'])
    expect(
      visibleProviders(list, { filterMode: 'all', keywords: ['anthropic'] }).map((p) => p.id),
    ).toEqual(['p_a'])
  })

  it('matches against the provider models haystack when supplied (E75)', () => {
    const index = new Map([['p_x', 'flux-pro Flux Pro']])
    expect(
      visibleProviders(list, { filterMode: 'all', keywords: ['flux'], modelsIndex: index }).map((p) => p.id),
    ).toEqual(['p_x'])
  })
})
