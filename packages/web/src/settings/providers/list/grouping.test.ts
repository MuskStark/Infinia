/*
 * Preset-instance grouping (specs/web/SPEC.md R48, card C1): providers fold
 * into collapsible groups only when ≥2 visible providers share a `presetId`;
 * groups anchor at their first member's index and keep the caller's order.
 * Behaviour adapted from Cherry Studio `providerGrouping.ts` examples
 * (AGPL-3.0; see third_party/port-manifest.json).
 */
import { describe, expect, it } from 'vitest'
import type { Provider } from '@infinia/v2-protocol'

import { getGroupedPresetIds, groupProvidersByPreset } from './grouping.js'

function provider(id: string, presetId: string | null | undefined, enabled = true): Provider {
  return { id, name: id, presetId, enabled, providerType: 'openai-compatible', hasApiKey: true }
}

describe('provider grouping (specs/web R48)', () => {
  it('groups only presets with two or more instances (E79)', () => {
    const providers = [
      provider('p_solo', 'anthropic'),
      provider('p_z1', 'zhipu'),
      provider('p_z2', 'zhipu'),
      provider('p_custom', null),
    ]
    expect(getGroupedPresetIds(providers)).toEqual(new Set(['zhipu']))
  })

  it('never groups custom providers even when several exist (E79)', () => {
    const providers = [provider('p_c1', null), provider('p_c2', null), provider('p_c3', undefined)]
    expect(getGroupedPresetIds(providers)).toEqual(new Set())
  })

  it('folds same-preset providers into one group anchored at the first member (E79)', () => {
    const z1 = provider('p_z1', 'zhipu')
    const z2 = provider('p_z2', 'zhipu')
    const z3 = provider('p_z3', 'zhipu')
    const solo = provider('p_solo', null)
    const entries = groupProvidersByPreset([solo, z1, z2, z3])
    expect(entries).toEqual([
      { kind: 'single', provider: solo },
      { kind: 'group', presetId: 'zhipu', members: [z1, z2, z3] },
    ])
  })

  it('keeps interleaved singles in place around the group (E79)', () => {
    const a = provider('p_a', null)
    const z1 = provider('p_z1', 'zhipu')
    const b = provider('p_b', 'deepseek')
    const z2 = provider('p_z2', 'zhipu')
    const entries = groupProvidersByPreset([a, z1, b, z2])
    expect(entries.map((entry) => entry.kind)).toEqual(['single', 'group', 'single'])
    const group = entries[1]
    if (group?.kind !== 'group') throw new Error('expected a group entry for zhipu')
    expect(group.members.map((member) => member.id)).toEqual(['p_z1', 'p_z2'])
    expect(group.presetId).toBe('zhipu')
  })

  it('downgrades to singles when the second instance is filtered away', () => {
    // The grouping runs on the VISIBLE list: one zhipu instance visible → plain row.
    const providers = [provider('p_z1', 'zhipu')]
    expect(groupProvidersByPreset(providers)).toEqual([{ kind: 'single', provider: providers[0] }])
  })

  it('keeps the caller order inside the members list (no re-sorting)', () => {
    // Partition happens upstream; grouping must not reorder members.
    const zEnabled = provider('p_z_on', 'zhipu', true)
    const zDisabled = provider('p_z_off', 'zhipu', false)
    const entries = groupProvidersByPreset([zDisabled, zEnabled])
    const group = entries[0]
    if (group?.kind !== 'group') throw new Error('expected a group entry for zhipu')
    expect(group.members.map((member) => member.id)).toEqual(['p_z_off', 'p_z_on'])
  })
})
