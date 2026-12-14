export { STORE_ERROR_CODES, StoreError } from './errors.js'
export type { StoreErrorCode } from './errors.js'

export { STORE_CONFIG_KEY, base64ToBytes, createStoreConfigSource, emptyStoreConfig } from './config.js'
export type { ResolvedStoreSource, StoreConfigSource, StoreConfigSourceOptions, StorePublicKeys } from './config.js'

export {
  CATALOG_BACKOFF_MAX_MS,
  CATALOG_BACKOFF_START_MS,
  CATALOG_PATH,
  CATALOG_THROTTLE_MS,
  CATALOG_TIMEOUT_MS,
  STORE_SNAPSHOT_KEY,
  STORE_STATE_KEY,
  CatalogFetcher,
  transportCodeOf,
} from './catalog.js'
export type { CatalogFetcherOptions } from './catalog.js'

export { comparePackageVersions, filterEntries, sortedCatalogEntry, sortEntries } from './catalog-query.js'
export type { CatalogKind, CatalogQuery } from './catalog-query.js'

export { BYTE_CACHE_LIMIT, DEFAULT_CACHE_TTL_MS, DOWNLOAD_PATH, DOWNLOAD_TIMEOUT_MS, PluginStoreService } from './service.js'
export type {
  InstallerLike,
  StoreAccountPort,
  StoreInstallResult,
  StoreLocalInstallResult,
  PluginStoreServiceOptions,
} from './service.js'

export { FakeGuardedHttp, FakeTransportError, makeTestSigner, webCryptoEd25519Verifier } from './testing.js'
export type { FakeHttpRoute, TestStoreSigner } from './testing.js'
