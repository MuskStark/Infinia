import { describe, expect, it } from 'vitest'

import { PRESET_PROVIDER_TYPES, PROVIDER_PRESETS, endpointToProviderType, presetHasModelListing, providerPresetOf } from './presets.js'

/**
 * Preset catalogue (PORT-PLAN.md §3, card C0; data from the MIT-licensed
 * `@cherrystudio/provider-registry` `data/providers`, unmodified): endpoint
 * mapping, per-entry shape, and the skip rules (no mappable default endpoint,
 * or a mapped endpoint without a published base URL).
 */

describe('endpoint → providerType mapping (card C0)', () => {
  it('maps the three supported endpoint keys', () => {
    expect(endpointToProviderType('openai-chat-completions')).toBe('openai-compatible')
    expect(endpointToProviderType('anthropic-messages')).toBe('anthropic')
    expect(endpointToProviderType('google-generate-content')).toBe('gemini')
  })

  it('returns null for endpoint keys with no counterpart of the three', () => {
    expect(endpointToProviderType('openai-responses')).toBeNull()
    expect(endpointToProviderType('ollama-chat')).toBeNull()
    expect(endpointToProviderType('openai-image-generation')).toBeNull()
  })

  it('only ever yields the three catalogue provider types', () => {
    for (const value of Object.values(endpointToProviderTypeAnything())) {
      if (value !== null) expect(PRESET_PROVIDER_TYPES).toContain(value)
    }
  })
})

describe('PROVIDER_PRESETS (card C0)', () => {
  it('every preset resolves a provider type and an http(s) base URL', () => {
    expect(PROVIDER_PRESETS.length).toBeGreaterThan(0)
    for (const preset of PROVIDER_PRESETS) {
      expect(PRESET_PROVIDER_TYPES).toContain(preset.providerType)
      expect(preset.id).not.toBe('')
      expect(preset.name).not.toBe('')
      expect(preset.defaultBaseUrl).toMatch(/^https?:\/\//)
    }
  })

  it('skips presets whose default endpoint maps to none of the three and no served fallback exists', () => {
    const ids = new Set(PROVIDER_PRESETS.map((preset) => preset.id))
    // `openai` and the codex/cli presets default to openai-responses with no
    // served fallback config; `comfyui` only declares an image endpoint;
    // ollama (`ollama-chat` default) and new-api (no default) now land via
    // the R74 served-endpoint fallback — see the test below.
    // `omlx`/`rapid-mlx` land via the same fallback (served config + base URL).
    for (const id of ['openai', 'comfyui', 'openai-codex', 'grok-cli']) {
      expect(ids.has(id), id).toBe(false)
    }
  })

  it('admits presets via the served-endpoint fallback over their declared configs (R74, card U3)', () => {
    // ovms: no defaultChatEndpoint, one config — projects from it.
    const ovms = providerPresetOf('ovms')
    expect(ovms).toMatchObject({
      id: 'ovms',
      name: 'OpenVINO Model Server',
      providerType: 'openai-compatible',
      defaultBaseUrl: 'http://localhost:8000/v3/',
    })
    expect(ovms?.authOptional).toBe(true)
    // ollama: the `ollama-chat` default is unmapped, but the registry itself
    // declares an anthropic-messages config — the row exists 1:1 with
    // Cherry's list (E160's 19th row).
    expect(providerPresetOf('ollama')).toMatchObject({
      id: 'ollama',
      providerType: 'anthropic',
      defaultBaseUrl: 'http://localhost:11434',
    })
    // new-api: no default endpoint; its openai-chat-completions config has a
    // usable base URL, its bare anthropic config does not.
    expect(providerPresetOf('new-api')).toMatchObject({
      id: 'new-api',
      providerType: 'openai-compatible',
      defaultBaseUrl: 'http://localhost:3000',
    })
  })

  it('skips mapped-endpoint presets that publish no default base URL', () => {
    const ids = new Set(PROVIDER_PRESETS.map((preset) => preset.id))
    for (const id of ['azure-openai', 'vertexai', 'aws-bedrock', 'gpustack']) {
      expect(ids.has(id), id).toBe(false)
    }
  })

  it('keeps and shapes the well-known presets', () => {
    const anthropic = providerPresetOf('anthropic')
    expect(anthropic).toMatchObject({
      id: 'anthropic',
      name: 'Anthropic',
      providerType: 'anthropic',
      defaultBaseUrl: 'https://api.anthropic.com',
    })
    expect(anthropic?.website?.official).toMatch(/^https?:\/\//)

    const silicon = providerPresetOf('silicon')
    expect(silicon).toMatchObject({
      id: 'silicon',
      providerType: 'openai-compatible',
      defaultBaseUrl: 'https://api.siliconflow.cn/v1',
    })

    // A google-generate-content preset maps to the `google` catalogue type.
    const google = PROVIDER_PRESETS.find((preset) => preset.providerType === 'gemini')
    expect(google).toBeDefined()

    // The auth-optional local servers carry the registry flag.
    const lmstudio = providerPresetOf('lmstudio')
    expect(lmstudio?.authOptional).toBe(true)
    expect(providerPresetOf('anthropic')?.authOptional).toBe(false)
  })

  it('ids are unique', () => {
    const ids = PROVIDER_PRESETS.map((preset) => preset.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('upstream model-list capability (R66〔2026-12-05 补, card C9〕)', () => {
  it('every preset carries a modelListSource and the api/registry split matches the registry flags', () => {
    expect(PROVIDER_PRESETS.every((preset) => preset.modelListSource === 'api' || preset.modelListSource === 'registry')).toBe(true)
    // The registry-sourced presets (no enumeration endpoint) survive the C0 filter.
    const registryIds = PROVIDER_PRESETS.filter((preset) => preset.modelListSource === 'registry').map((preset) => preset.id)
    expect(registryIds).toEqual(['claude-code', 'tokenhub', 'voyageai', 'longcat'])
    expect(registryIds.length).toBeGreaterThan(0)
  })

  it('presetHasModelListing answers false only for registry-sourced presets (and unknown ids)', () => {
    expect(presetHasModelListing('deepseek')).toBe(true)
    expect(presetHasModelListing('claude-code')).toBe(false)
    // A custom provider has no preset link — the caller treats unknown ids as enumerable.
    expect(presetHasModelListing('no-such-preset')).toBe(true)
  })
})

/** `endpointToProviderType` applied over every endpoint key the registry uses. */
function endpointToProviderTypeAnything(): Array<ReturnType<typeof endpointToProviderType>> {
  const endpoints = [
    'openai-chat-completions',
    'anthropic-messages',
    'google-generate-content',
    'openai-responses',
    'openai-embeddings',
    'openai-image-generation',
    'openai-image-edit',
    'ollama-chat',
  ] as const
  return endpoints.map((endpoint) => endpointToProviderType(endpoint))
}
