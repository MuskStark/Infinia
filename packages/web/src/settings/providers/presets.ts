// Portions Copyright (c) Cherry Studio contributors — MIT (see third_party/port-manifest.json); MODIFIED: unmodified registry data, re-exported (card C0/C9) — the module only imports the bundled `data/providers.json` and projects it into the Infinia preset shape; the endpoint→providerType mapping, the skip rules and the `modelListSource` projection are new Infinia code, no upstream logic was copied. Card U3 (R74): the single-endpoint fallback admits `ovms`, and the localized display labels (`app.providers.preset.*`, ported from Cherry's `provider.*` i18n) arrive through `presetLabel`.
import { bundledProviders } from '@cherrystudio/provider-registry/data/providers'
import type { TFunction } from 'i18next'
import type { Provider } from '@infinia/v2-protocol'

/**
 * Provider preset catalogue (PORT-PLAN.md §3, card C0): a pure-data module
 * over the bundled `@cherrystudio/provider-registry` providers (MIT; the
 * import style mirrors `packages/adapters/src/chat/catalog.ts`'s data/models
 * import; no upstream code — unmodified data, re-exported, recorded in
 * `third_party/port-manifest.json`).
 *
 * Endpoint mapping (card C0): the registry's `defaultChatEndpoint` names the
 * wire; only the three endpoints this product serves map onto a catalogue
 * provider type — `openai-chat-completions` → `openai-compatible`,
 * `anthropic-messages` → `anthropic`, `google-generate-content` → `google`.
 * Presets whose default endpoint maps to none of the three are skipped, as
 * are presets whose mapped endpoint publishes no default base URL (Azure /
 * Vertex / Bedrock build their host per deployment; GPUStack has none) —
 * every catalogue entry therefore resolves a type AND a base URL.
 *
 * 〔2026-12-05 补，卡 U3，specs/web R74〕a preset whose default endpoint is
 * missing or maps to none of the three served endpoints falls back to its
 * endpoint configs, in the served-endpoint preference order, taking the
 * first one with a usable base URL (the registry's `ovms` — Intel OVMS —
 * lands via its single config; `ollama` via its registry-declared
 * anthropic-messages config at `http://localhost:11434`; `new-api` via its
 * openai-chat-completions config; `comfyui`'s image-only endpoint and
 * `openai`'s responses-only endpoints stay out). The list column renders
 * every catalogue entry as a row, so the served endpoints must not silently
 * drop a provider Cherry's list shows.
 */

/** The three catalogue provider types (the card's mapping targets). */
export const PRESET_PROVIDER_TYPES = ['openai-compatible', 'anthropic', 'gemini'] as const
export type PresetProviderType = (typeof PRESET_PROVIDER_TYPES)[number]

/** One registry preset projected for the settings UI. */
export interface ProviderPreset {
  id: string
  name: string
  description: string
  providerType: PresetProviderType
  defaultBaseUrl: string
  website?: {
    official?: string
    docs?: string
    apiKey?: string
  }
  /** Registry flag: the provider serves requests without a credential. */
  authOptional: boolean
  /**
   * R66〔2026-12-05 补, card C9〕: where the registry takes this preset's
   * model list from — `'api'` presets have a real model-list endpoint, the
   * `'registry'` ones ship a fixed catalogue with nothing to enumerate, so
   * their upstream listing (and thus the sync preview) fails.
   */
  modelListSource: 'api' | 'registry'
}

/** The card's endpoint-key → catalogue provider-type mapping. */
export function endpointToProviderType(endpoint: string): PresetProviderType | null {
  switch (endpoint) {
    case 'openai-chat-completions':
      return 'openai-compatible'
    case 'anthropic-messages':
      return 'anthropic'
    case 'google-generate-content':
      return 'gemini'
    default:
      return null
  }
}

/** http(s) URL guard — a malformed or empty registry URL skips the preset. */
function isUsableBaseUrl(value: unknown): value is string {
  return typeof value === 'string' && /^https?:\/\//.test(value)
}

/** One registry entry → catalogue preset, or null when it cannot resolve. */
function toPreset(entry: (typeof bundledProviders.providers)[number]): ProviderPreset | null {
  const configs = entry.endpointConfigs as Record<string, { baseUrl?: string } | undefined> | undefined
  // R74 (card U3): the registry's default endpoint names the wire when it is
  // one of the three served endpoints; otherwise the first served endpoint
  // with a usable base URL does (ovms, ollama, new-api land this way).
  const defaultEndpoint = entry.defaultChatEndpoint
  const endpoint =
    defaultEndpoint !== null && defaultEndpoint !== undefined && endpointToProviderType(defaultEndpoint) !== null
      ? defaultEndpoint
      : fallbackEndpointKey(configs)
  if (endpoint === null) return null
  const providerType = endpointToProviderType(endpoint)
  if (providerType === null) return null
  const defaultBaseUrl = configs?.[endpoint]?.baseUrl
  if (!isUsableBaseUrl(defaultBaseUrl)) return null
  const website = entry.metadata?.website
  // The registry types `modelListSource` over its endpoint union; read it
  // through the plain string-keyed view like the endpoint configs above.
  const modelListSource = (entry as { modelListSource?: unknown }).modelListSource
  return {
    id: entry.id,
    name: entry.name,
    description: entry.description ?? entry.name,
    providerType,
    defaultBaseUrl,
    ...(website !== undefined
      ? {
          website: {
            ...(typeof website.official === 'string' ? { official: website.official } : {}),
            ...(typeof website.docs === 'string' ? { docs: website.docs } : {}),
            ...(typeof website.apiKey === 'string' ? { apiKey: website.apiKey } : {}),
          },
        }
      : {}),
    authOptional: entry.authOptional === true,
    modelListSource: modelListSource === 'registry' ? 'registry' : 'api',
  }
}

/**
 * The served-endpoint preference order for the R74 fallback: the first
 * declared config matching one of these keys (with a usable base URL)
 * becomes the preset's projected endpoint.
 */
const FALLBACK_ENDPOINT_PREFERENCE: readonly string[] = [
  'openai-chat-completions',
  'anthropic-messages',
  'google-generate-content',
]

/** The first served endpoint with a usable base URL among the configs, or null. */
function fallbackEndpointKey(
  configs: Record<string, { baseUrl?: string } | undefined> | undefined,
): string | null {
  if (configs === undefined) return null
  for (const key of FALLBACK_ENDPOINT_PREFERENCE) {
    if (configs[key] !== undefined && isUsableBaseUrl(configs[key]?.baseUrl)) return key
  }
  return null
}

/** The shipped preset catalogue (registry order, parsed once at import). */
export const PROVIDER_PRESETS: ProviderPreset[] = bundledProviders.providers.flatMap((entry) => {
  const preset = toPreset(entry)
  return preset === null ? [] : [preset]
})

/** Catalogue entry by preset id, or undefined. */
export function providerPresetOf(id: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((preset) => preset.id === id)
}

/**
 * The presets whose Cherry display label differs from the registry `name`
 * (R74/U3): the map keys are exactly the i18n keys that exist in both
 * bundles, so the lookup stays strictly typed — ids outside the map display
 * the registry name as-is (Cherry does the same via its label fallback).
 */
const LABELLED_PRESETS = {
  silicon: 'app.providers.preset.silicon',
  ovms: 'app.providers.preset.ovms',
  zhipu: 'app.providers.preset.zhipu',
  deepseek: 'app.providers.preset.deepseek',
  alayanew: 'app.providers.preset.alayanew',
  aionly: 'app.providers.preset.aionly',
  lanyun: 'app.providers.preset.lanyun',
  ppio: 'app.providers.preset.ppio',
  qiniu: 'app.providers.preset.qiniu',
  copilot: 'app.providers.preset.copilot',
  moonshot: 'app.providers.preset.moonshot',
  'moonshot-global': 'app.providers.preset.moonshot-global',
  baichuan: 'app.providers.preset.baichuan',
  dashscope: 'app.providers.preset.dashscope',
  stepfun: 'app.providers.preset.stepfun',
  doubao: 'app.providers.preset.doubao',
  minimax: 'app.providers.preset.minimax',
  nvidia: 'app.providers.preset.nvidia',
  modelscope: 'app.providers.preset.modelscope',
  xirang: 'app.providers.preset.xirang',
  'baidu-cloud': 'app.providers.preset.baidu-cloud',
  voyageai: 'app.providers.preset.voyageai',
  longcat: 'app.providers.preset.longcat',
  zai: 'app.providers.preset.zai',
  'minimax-global': 'app.providers.preset.minimax-global',
} as const

/** The localized display label of a preset (Cherry `provider.*` labels): labelled ids resolve through i18n, the rest show the registry name. */
export function presetLabel(preset: ProviderPreset, t: TFunction): string {
  const key = LABELLED_PRESETS[preset.id as keyof typeof LABELLED_PRESETS]
  return key === undefined ? preset.name : t(key)
}

/**
 * A provider's display name (R76/U3): a preset instance whose stored name is
 * still the registry default shows the localized preset label; a renamed
 * instance (user settings win, R74) and custom providers show the stored
 * name.
 */
export function providerDisplayName(
  provider: Pick<Provider, 'presetId' | 'name'>,
  t: TFunction,
): string {
  if (provider.presetId === null || provider.presetId === undefined) return provider.name
  const preset = providerPresetOf(provider.presetId)
  if (preset === undefined || preset.name !== provider.name) return provider.name
  return presetLabel(preset, t)
}

/**
 * R66 (card C9): whether the preset's upstream exposes a model-list
 * endpoint. Custom providers (no preset link) are assumed enumerable; the
 * registry-sourced presets are not — their sync preview fails at the
 * upstream, which the drawer surfaces as its error state with the
 * manual-add hint.
 */
export function presetHasModelListing(presetId: string): boolean {
  const preset = providerPresetOf(presetId)
  return preset === undefined || preset.modelListSource !== 'registry'
}
