/*
 * Catalogue placeholder rows (specs/web R74, card U3): the fixed order, the
 * no-instance rule, the filter-mode interaction and the keyword matcher.
 */
import { describe, expect, it } from 'vitest'
import type { Provider } from '@infinia/v2-protocol'

import { CATALOG_PRESET_ORDER, placeholderPresets } from './placeholders.js'
import { splitKeywords } from './search.js'
import { PROVIDER_PRESETS, presetLabel } from '../presets.js'

const identityLabel = (preset: { name: string }): string => preset.name

function provider(id: string, presetId: string | null): Provider {
  return { id, name: id, providerType: 'openai-compatible', hasApiKey: true, ...(presetId !== null ? { presetId } : {}) }
}

const labels = (providers: Provider[]): string[] =>
  placeholderPresets(providers, { filterMode: 'all', keywords: [], labelOf: identityLabel }).map((preset) => preset.id)

describe('placeholderPresets (specs/web R74, card U3)', () => {
  it('orders the catalogue: the fixed screenshot head, then the registry tail', () => {
    expect(CATALOG_PRESET_ORDER.slice(0, 19)).toEqual([
      'deepseek',
      'cherryin',
      'silicon',
      'aihubmix',
      'ovms',
      'ocoolai',
      'zhipu',
      'alayanew',
      'dmxapi',
      'aionly',
      'burncloud',
      '302ai',
      'lanyun',
      'ph8',
      'sophnet',
      'ppio',
      'qiniu',
      'openrouter',
      'ollama',
    ])
    // Every catalogue preset appears exactly once; the prefix ids all exist.
    expect(new Set(CATALOG_PRESET_ORDER).size).toBe(CATALOG_PRESET_ORDER.length)
    for (const id of CATALOG_PRESET_ORDER) {
      expect(PROVIDER_PRESETS.some((preset) => preset.id === id), id).toBe(true)
    }
  })

  it('skips presets that have an instance and keeps the fixed order otherwise', () => {
    const ids = labels([provider('p_1', 'deepseek'), provider('p_2', 'zhipu')])
    expect(ids).toContain('cherryin')
    expect(ids).toContain('silicon')
    expect(ids).not.toContain('deepseek')
    expect(ids).not.toContain('zhipu')
    // The fixed head still leads after the removals.
    expect(ids[0]).toBe(ids.includes('deepseek') ? 'deepseek' : 'cherryin')
  })

  it('「已启用」 hides every placeholder, 「已禁用」 keeps them all (R74)', () => {
    const providers = [provider('p_1', 'deepseek')]
    const enabled = placeholderPresets(providers, { filterMode: 'enabled', keywords: [], labelOf: identityLabel })
    expect(enabled).toEqual([])
    const disabled = placeholderPresets(providers, { filterMode: 'disabled', keywords: [], labelOf: identityLabel })
    expect(disabled.map((preset) => preset.id)).not.toContain('deepseek')
    expect(disabled.length).toBe(CATALOG_PRESET_ORDER.length - 1)
  })

  it('matches keywords AND-style over id, localized label, registry name and description (R45 shape)', () => {
    const zhDeepseekLabel = (preset: { id: string }): string => (preset.id === 'deepseek' ? '深度求索' : preset.id)
    // The localized label is searchable.
    expect(
      placeholderPresets([], { filterMode: 'all', keywords: splitKeywords('深度求索'), labelOf: zhDeepseekLabel }).map(
        (preset) => preset.id,
      ),
    ).toEqual(['deepseek'])
    // So are the registry name and the id.
    expect(
      placeholderPresets([], { filterMode: 'all', keywords: splitKeywords('OpenVINO'), labelOf: identityLabel }).map(
        (preset) => preset.id,
      ),
    ).toEqual(['ovms'])
    // Multiple keywords must all hit; a miss filters the row out.
    expect(
      placeholderPresets([], { filterMode: 'all', keywords: splitKeywords('openvino server'), labelOf: identityLabel }).map(
        (preset) => preset.id,
      ),
    ).toEqual(['ovms'])
    expect(
      placeholderPresets([], { filterMode: 'all', keywords: splitKeywords('zzz'), labelOf: identityLabel }),
    ).toEqual([])
  })

  it('presetLabel resolves the localized label for labelled ids and the registry name otherwise', () => {
    const fakeT = ((key: string): string => `zh:${key}`) as never
    const deepseek = PROVIDER_PRESETS.find((preset) => preset.id === 'deepseek')
    const openrouter = PROVIDER_PRESETS.find((preset) => preset.id === 'openrouter')
    expect(deepseek !== undefined && presetLabel(deepseek, fakeT)).toBe('zh:app.providers.preset.deepseek')
    expect(openrouter !== undefined && presetLabel(openrouter, fakeT)).toBe(openrouter?.name)
  })
})
