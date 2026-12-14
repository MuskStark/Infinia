/**
 * Store adapters (card R10.9, specs/store S-12): the guarded HTTP transport,
 * the crypto re-exports and the local package reader.
 */
export { createGuardedHttp } from './guarded-http.js'
export type {
  GuardedHttpOptions,
  GuardedRequestFactory,
  GuardedRequestHandle,
  GuardedRequestOptions,
  GuardedResponseStream,
  ResolvedAddress,
} from './guarded-http.js'
export type { GuardedLookup } from './guarded-http.js'
export { readLocalPackage } from './local-package.js'
export { sha256Of, verifyEd25519 } from './crypto.js'
