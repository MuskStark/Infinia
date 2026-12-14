// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: ported from upstream
// `customProviderCreation.ts` — the trim-before-submit discipline and the
// payload-shape contract are kept, but Cherry's multi-endpoint config map
// (endpointConfigs + defaultChatEndpoint + the image-endpoint branches and
// the host validation/preview helpers) collapses to our single `baseUrl`
// per provider, and the copy / preset-instance builders take over what the
// upstream editor drawer assembled (R54/R56/R57).
import type { TFunction } from 'i18next'
import type { CreateProviderBody, Provider, ProviderType } from '@infinia/v2-protocol'

import type { ProviderPreset } from '../presets.js'

/**
 * The copy name (R54): the source name plus the localized 「副本」suffix —
 * the suffix is a user-facing string and goes through i18n (card C11), the
 * same key the duplicate toast's copy.done uses for its noun.
 */
export function copyNameOf(name: string, t: TFunction): string {
  return `${name}${t('app.providers.copy.nameSuffix')}`
}

export interface CustomProviderInput {
  name: string
  providerType: ProviderType
  /** Optional; a blank draft submits no field at all. */
  baseUrl?: string
}

/**
 * The 自定义 create form's POST body (R57): trimmed name, trimmed base URL,
 * no `apiKey`/`presetId`/`enabled` — a custom provider starts keyless and
 * enabled (absent = enabled).
 */
export function buildCustomProviderPayload(input: CustomProviderInput): CreateProviderBody {
  const baseUrl = input.baseUrl?.trim() ?? ''
  return {
    providerType: input.providerType,
    name: input.name.trim(),
    ...(baseUrl !== '' ? { baseUrl } : {}),
  }
}

/**
 * The 复制 action's POST body (R54): same provider facts under the suffixed
 * name, disabled, never an `apiKey` — the key is write-only and its plaintext
 * never reaches the client, so a copy always starts keyless.
 */
export function buildProviderCopyPayload(provider: Provider, t: TFunction): CreateProviderBody {
  const presetId = provider.presetId ?? null
  return {
    providerType: provider.providerType,
    name: copyNameOf(provider.name, t),
    ...(provider.baseUrl !== undefined ? { baseUrl: provider.baseUrl } : {}),
    ...(presetId !== null ? { presetId } : {}),
    enabled: false,
  }
}

/**
 * One preset instance's POST body (R56/R57): the catalogue defaults — the
 * preset's own name and published base URL — with the preset link and
 * enabled, never an `apiKey`.
 */
export function buildPresetInstancePayload(preset: ProviderPreset): CreateProviderBody {
  return {
    providerType: preset.providerType,
    name: preset.name,
    baseUrl: preset.defaultBaseUrl,
    presetId: preset.id,
    enabled: true,
  }
}
