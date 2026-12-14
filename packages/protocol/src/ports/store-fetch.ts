/**
 * Store transport ports (specs/store S-12): the guarded binary HTTP channel
 * the app uses for the catalog and package downloads, and the two crypto
 * primitives the core needs but cannot perform itself (it imports no Node
 * built-ins). Implementations: `packages/adapters/src/store`.
 */

export interface GuardedHttpInit {
  method?: 'GET' | 'POST'
  headers?: Record<string, string>
  body?: Uint8Array
  /** `false` = refuse loopback and private addresses before any request (R2). */
  allowPrivate: boolean
  timeoutMs: number
}

export interface GuardedHttpResponse {
  status: number
  /** Header names lower-cased. */
  headers: Record<string, string>
  body: Uint8Array
}

/**
 * Binary-capable HTTP with the store's safety rules built in (named `request`
 * because the boundary fence forbids a bare `fetch(` in the core packages):
 * redirects are
 * never followed (a 3xx resolves as-is), the private-address policy runs
 * before the request, and the deadline is honoured.
 *
 * Rejections carry an `Error` whose `code` is one of:
 * `'URL_REJECTED'` (not an http(s) URL), `'ADDRESS_REFUSED'` (private
 * address while not allowed), `'NETWORK_FAILED'`, `'UPSTREAM_TIMEOUT'`,
 * `'ABORTED'`.
 */
export interface GuardedHttpPort {
  request(url: string, init: GuardedHttpInit, signal?: AbortSignal): Promise<GuardedHttpResponse>
}

/** Lowercase hex SHA-256 of the bytes. */
export type Sha256 = (bytes: Uint8Array) => Promise<string>

/** True when `signature` is a valid Ed25519 signature of `payload` by `publicKey`. */
export type Ed25519Verifier = (
  payload: Uint8Array,
  signature: Uint8Array,
  publicKey: Uint8Array,
) => Promise<boolean>

/** Error of the store domain: a stable code plus the S-12 details. */
export type StoreErrorCode =
  | 'UPSTREAM_STORE_FAILED'
  | 'STORE_SIGNATURE_INVALID'
  | 'PACKAGE_NOT_FOUND'
  | 'VERSION_NOT_FOUND'
  | 'PACKAGE_INVALID'
  | 'PACKAGE_INTEGRITY_FAILED'
  | 'PACKAGE_VERSION_CONFLICT'
  | 'PACKAGE_DEV_CONFLICT'
  // Paid reservation (specs/store R27): a paid version was downloaded
  // without a valid entitlement (or anonymously).
  | 'FORBIDDEN_ENTITLEMENT_REQUIRED'

export interface StoreErrorDetails {
  reason?: string
  path?: string
}
