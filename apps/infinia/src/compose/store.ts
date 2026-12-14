import {
  CatalogFetcher,
  PluginStoreService,
  createStoreConfigSource,
  emptyStoreConfig,
} from '@infinia/v2-agent'
import type { InstallerLike, StoreAccountPort, StoreConfigSource } from '@infinia/v2-agent'
import { createGuardedHttp, readLocalPackage, sha256Of, verifyEd25519 } from '@infinia/v2-adapters'
import type { Clock, Ed25519Verifier, GuardedHttpPort, Logger, Sha256, StoreConfig, StorePort } from '@infinia/v2-protocol'

import { OFFICIAL_ALLOW_PRIVATE, OFFICIAL_CLOUD_URL, OFFICIAL_STORE_KEY } from './cloud-defaults.js'

/**
 * The store block of the composition root (card R10.19, specs/store S-12):
 * the persisted configuration source under the data directory, layered with
 * the `INFINIA_CLOUD_*` environment and the built-in official defaults
 * (R1), feeding the guarded transport, the signed-catalog fetcher and the
 * two-step install service. An unconfigured origin (the empty url, the
 * pre-launch state) refuses every cloud read with the account domain's
 * `UNPROCESSABLE_CLOUD_UNCONFIGURED` code instead of a bogus network error.
 */

/** The R1 resolution result: one value per field, ready to use. */
export interface ResolvedCloudConfig {
  url: string
  storeKey: string
  allowPrivate: boolean
}

export interface ResolveCloudConfigInput {
  /** The persisted user settings (R1's first layer; empty fields = unset). */
  saved: StoreConfig
  /** Raw environment; only the composition root reads `INFINIA_CLOUD_*`. */
  env: NodeJS.ProcessEnv
  /** The built-in official defaults (`compose/cloud-defaults.ts`). */
  defaults: StoreConfig
  /** Receives one warning when the environment key is not a trust table. */
  logger: Logger
}

/** The trust-table grammar of the protocol `StoreKeySchema` (1–8 keys). */
function isTrustTable(text: string): boolean {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return false
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return false
  const entries = Object.entries(parsed)
  if (entries.length === 0 || entries.length > 8) return false
  return entries.every(([keyId, value]) => {
    if (keyId === '' || typeof value !== 'string') return false
    // 43-char base64url or 44-char standard base64 — both decode to 32 bytes.
    return /^[A-Za-z0-9_-]{43}$/.test(value) || /^[A-Za-z0-9+/]{43}=$/.test(value)
  })
}

/**
 * specs/store R1 as a pure function: settings → environment → built-in
 * defaults. `INFINIA_CLOUD_ALLOW_PRIVATE` enables private addresses only
 * with the exact value `1`; an environment `storeKey` that is not a valid
 * trust table warns once and falls to the next layer (fail closed).
 */
export function resolveCloudConfig(input: ResolveCloudConfigInput): ResolvedCloudConfig {
  const envUrl = input.env.INFINIA_CLOUD_URL ?? ''
  const url = input.saved.url !== '' ? input.saved.url : envUrl !== '' ? envUrl : input.defaults.url
  const envKey = input.env.INFINIA_CLOUD_STORE_KEY ?? ''
  let storeKey: string
  if (input.saved.storeKey !== '') {
    storeKey = input.saved.storeKey
  } else if (envKey !== '' && isTrustTable(envKey)) {
    storeKey = envKey
  } else {
    if (envKey !== '') {
      input.logger.warn('INFINIA_CLOUD_STORE_KEY is not a valid trust table; using the next source layer', {
        length: envKey.length,
      })
    }
    storeKey = input.defaults.storeKey
  }
  const allowPrivate =
    input.saved.allowPrivate || input.env.INFINIA_CLOUD_ALLOW_PRIVATE === '1' || input.defaults.allowPrivate
  return { url, storeKey, allowPrivate }
}

/** The coded refusal for the still-unconfigured origin (card R10.19). */
function cloudUnconfiguredError(): Error {
  return Object.assign(new Error('the cloud service origin is not configured'), {
    code: 'UNPROCESSABLE_CLOUD_UNCONFIGURED',
  })
}

export interface StoreWiringInput {
  store: StorePort
  clock: Clock
  logger: Logger
  /** The host environment (`INFINIA_CLOUD_*` layer of R1). */
  env: NodeJS.ProcessEnv
  /** The installer from `composePackages` (the R9 install step). */
  installer: InstallerLike
  /** Built-in defaults override (tests model an unconfigured cloud with an empty table). */
  defaults?: StoreConfig | undefined
  /**
   * The account port of specs/account R22 (paid downloads, entitlement
   * evidence), resolved lazily — the account block composes after this one,
   * so the holder fills in later (specs/store R27 〔2026-12-13 补 · 付费预留〕).
   */
  account?: { current: StoreAccountPort | undefined }
  /** Test overrides; the real implementations come from the adapters. */
  sha256?: Sha256 | undefined
  verify?: Ed25519Verifier | undefined
  http?: GuardedHttpPort | undefined
}

export interface StoreWired {
  /** The signed-catalog fetcher behind the /store catalog reads. */
  catalog: CatalogFetcher
  /** The two-step install flow behind the /store install routes. */
  pluginStore: PluginStoreService
  /** The persisted configuration the /store/config routes serve (R1). */
  config: StoreConfigSource
}

export function composeStore(input: StoreWiringInput): StoreWired {
  const defaults: StoreConfig = input.defaults ?? {
    url: OFFICIAL_CLOUD_URL,
    storeKey: OFFICIAL_STORE_KEY,
    allowPrivate: OFFICIAL_ALLOW_PRIVATE,
  }
  // R1 layering: the persisted settings are applied by the config source
  // itself, so the environment layer here carries only INFINIA_CLOUD_* (an
  // invalid environment key warns inside resolveCloudConfig and falls to the
  // defaults layer of the source).
  const envLayer = resolveCloudConfig({ saved: emptyStoreConfig(), env: input.env, defaults: emptyStoreConfig(), logger: input.logger })
  const config = createStoreConfigSource({ store: input.store, env: envLayer, defaults, logger: input.logger })
  const http = input.http ?? createGuardedHttp()
  // The catalog and the install flow read the origin through this wrapper: a
  // resolved empty url refuses up front with the account domain's code — the
  // two domains share one configuration and one pre-launch refusal. Not a
  // `StoreError`, so the fetcher's backoff state stays untouched.
  const refusingConfig: StoreConfigSource = {
    get: () => config.get(),
    patch: (body) => config.patch(body),
    resolve: async () => {
      const resolved = await config.resolve()
      if (!resolved.configured) throw cloudUnconfiguredError()
      return resolved
    },
  }
  const catalog = new CatalogFetcher({
    config: refusingConfig,
    store: input.store,
    http,
    verify: input.verify ?? verifyEd25519,
    clock: input.clock,
    logger: input.logger,
  })
  const pluginStore = new PluginStoreService({
    catalog,
    http,
    installer: input.installer,
    readLocalFile: readLocalPackage,
    sha256: input.sha256 ?? sha256Of,
    // Late-bound: the holder is filled by compose() once the account block
    // exists (a missing port = paid downloads read as anonymous).
    ...(input.account === undefined ? {} : { account: () => input.account?.current }),
    clock: input.clock,
    logger: input.logger,
  })
  return { catalog, pluginStore, config }
}
