/*
 * Provider list search (specs/web/SPEC.md R45, card C1): keyword matching
 * over provider name/id/preset name plus the per-provider model haystack.
 * Adapted from Cherry Studio `utils/providerDisplay.ts`
 * `matchKeywordsInProvider` (AGPL-3.0; see third_party/port-manifest.json).
 */
import { describe, expect, it } from 'vitest'
import type { Model, Provider } from '@infinia/v2-protocol'

import { buildProviderModelsIndex, matchKeywordsInProvider, providerSearchString, splitKeywords } from './search.js'

function provider(partial: Partial<Provider> & { id: string; name: string }): Provider {
  return { providerType: 'openai-compatible', hasApiKey: true, ...partial }
}

describe('splitKeywords (specs/web R45)', () => {
  it('splits on whitespace, lowercases and drops empties', () => {
    expect(splitKeywords('  Deep  SPACE  ')).toEqual(['deep', 'space'])
    expect(splitKeywords('   ')).toEqual([])
    expect(splitKeywords('')).toEqual([])
  })
})

describe('matchKeywordsInProvider (specs/web R45)', () => {
  it('matches everything on an empty query (E76)', () => {
    const p = provider({ id: 'p_1', name: 'DeepSeek' })
    expect(matchKeywordsInProvider([], p)).toBe(true)
  })

  it('matches the provider name case-insensitively (E76)', () => {
    const p = provider({ id: 'p_1', name: 'DeepSeek' })
    expect(matchKeywordsInProvider(['DEEP'], p)).toBe(true)
    expect(matchKeywordsInProvider(['seek'], p)).toBe(true)
    expect(matchKeywordsInProvider(['openai'], p)).toBe(false)
  })

  it('matches the provider id (R45)', () => {
    const p = provider({ id: 'p_9', name: 'DeepSeek' })
    expect(matchKeywordsInProvider(['p_9'], p)).toBe(true)
  })

  it('matches the preset catalogue name through presetId (R45)', () => {
    const p = provider({ id: 'p_2', name: 'My Anthropic', presetId: 'anthropic' })
    expect(matchKeywordsInProvider(['anthropic'], p)).toBe(true)
    // The display name matches independently too.
    expect(matchKeywordsInProvider(['my'], p)).toBe(true)
  })

  it('requires every keyword to hit (AND) (R45)', () => {
    const p = provider({ id: 'p_9', name: 'DeepSeek' })
    expect(matchKeywordsInProvider(['deep', 'p_9'], p)).toBe(true)
    expect(matchKeywordsInProvider(['deep', 'nope'], p)).toBe(false)
  })

  it('matches model ids and labels through the models haystack (E75)', () => {
    const models: Model[] = [
      { id: 'flux-pro', providerId: 'p_1', label: 'Flux Pro', contextWindow: 8192, maxOutput: 4096 },
      { id: 'gpt-5', providerId: 'p_2', label: 'GPT-5', contextWindow: 128000, maxOutput: 16384 },
    ]
    const index = buildProviderModelsIndex(models)
    const p1 = provider({ id: 'p_1', name: 'My Cloud' })
    const p2 = provider({ id: 'p_2', name: 'Other' })
    expect(matchKeywordsInProvider(['flux-pro'], p1, index.get('p_1'))).toBe(true)
    expect(matchKeywordsInProvider(['flux'], p1, index.get('p_1'))).toBe(true)
    expect(matchKeywordsInProvider(['pro'], p1, index.get('p_1'))).toBe(true)
    expect(matchKeywordsInProvider(['gpt-5'], p1, index.get('p_1'))).toBe(false)
    expect(matchKeywordsInProvider(['gpt'], p2, index.get('p_2'))).toBe(true)
  })

  it('indexes an empty model list to nothing', () => {
    expect(buildProviderModelsIndex([]).size).toBe(0)
    // The raw haystack carries name and id; lowercasing happens in the matcher.
    const haystack = providerSearchString(provider({ id: 'p_1', name: 'DeepSeek' }))
    expect(haystack).toContain('DeepSeek')
    expect(haystack).toContain('p_1')
  })
})
