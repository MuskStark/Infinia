import { ProviderTypes } from '@infinia/v2-protocol'
import type { ProviderType, SettingsDocument, StorePort } from '@infinia/v2-protocol'

import type { ProviderService } from '@infinia/v2-agent'

/**
 * Provider configuration for the composition root (provider-configuration
 * card): configuration lives in the store (via the agent's `ProviderService`);
 * the environment is only a **first-boot seed** — when the provider store is
 * empty and `INFINIA_PROVIDER_TYPE` (plus `INFINIA_API_KEY` and
 * `INFINIA_MODEL`) is set, one provider record is created and its model is
 * written to `chat.defaultModelId` so unattended starts work. In every other
 * case the environment is no longer consulted for runtime configuration.
 */

export interface ProviderSeedConfig {
  providerType: ProviderType
  baseUrl?: string
  apiKey: string
  model: string
}

function requireValue(raw: string | undefined, name: string): string {
  if (raw === undefined || raw === '') {
    throw new Error(`${name} is required when INFINIA_PROVIDER_TYPE is set.`)
  }
  return raw
}

/**
 * Reads the provider seed environment; `null` when no seed is requested.
 * Synchronous and fail-closed: a set but invalid `INFINIA_PROVIDER_TYPE`, or
 * a missing `INFINIA_API_KEY`/`INFINIA_MODEL`, throws so the misconfiguration
 * is visible at startup (unchanged from the previous temporary behaviour).
 */
export function readProviderConfig(env: NodeJS.ProcessEnv): ProviderSeedConfig | null {
  const rawType = env.INFINIA_PROVIDER_TYPE
  if (rawType === undefined || rawType === '') return null
  const providerType = ProviderTypes.find((candidate) => candidate === rawType)
  if (providerType === undefined) {
    throw new Error(
      `INFINIA_PROVIDER_TYPE must be one of ${ProviderTypes.join('|')}, got ${JSON.stringify(rawType)}`,
    )
  }
  const apiKey = requireValue(env.INFINIA_API_KEY, 'INFINIA_API_KEY')
  const model = requireValue(env.INFINIA_MODEL, 'INFINIA_MODEL')
  const baseUrl = env.INFINIA_BASE_URL
  return {
    providerType,
    apiKey,
    model,
    ...(baseUrl === undefined || baseUrl === '' ? {} : { baseUrl }),
  }
}

/** Outcome of one seed attempt (surfaced on `ComposedApp.providerSeed`). */
export interface ProviderSeedOutcome {
  /** `true` when a provider record was created and the default model set. */
  seeded: boolean
  providerId?: string
  modelId?: string
  /** Why nothing was seeded (no env, existing providers, store failure). */
  reason?: string
}

/**
 * First-boot seed: when the provider store is empty and the environment
 * carries a complete provider configuration, create that provider record
 * (key stored through the service's private slot) and set `chat.defaultModelId`
 * to the configured model. Never throws — failures come back as an outcome
 * with a `reason`, so composition cannot crash on a store hiccup.
 */
export async function seedProviderFromEnv(args: {
  store: StorePort
  env: NodeJS.ProcessEnv
  providers: ProviderService
  /** Structural patch seam — the composition root passes its wrapped settings. */
  settings: { patch(body: unknown): Promise<SettingsDocument> }
}): Promise<ProviderSeedOutcome> {
  let config: ProviderSeedConfig | null
  try {
    config = readProviderConfig(args.env)
  } catch (error) {
    return { seeded: false, reason: error instanceof Error ? error.message : String(error) }
  }
  if (config === null) return { seeded: false, reason: 'INFINIA_PROVIDER_TYPE is not set' }
  try {
    const existing = await args.providers.list({ limit: 1 })
    if (existing.items.length > 0) {
      return { seeded: false, reason: 'provider configuration already exists' }
    }
    const created = await args.providers.create({
      providerType: config.providerType,
      name: 'Environment seed',
      apiKey: config.apiKey,
      // The seed's model enters the provider's model list directly (S-15
      // 〔2026-12-03 补〕), so GET /models works without an explicit sync.
      model: config.model,
      ...(config.baseUrl === undefined ? {} : { baseUrl: config.baseUrl }),
    })
    await args.settings.patch({ chat: { defaultModelId: config.model } })
    return { seeded: true, providerId: created.id, modelId: config.model }
  } catch (error) {
    return {
      seeded: false,
      reason: error instanceof Error ? error.message : String(error),
    }
  }
}
