import type { StoreErrorCode as ProtocolStoreErrorCode } from '@infinia/v2-protocol'

/**
 * Store-domain error surface (specs/store S-12, S-15 error table): the eight
 * protocol codes ride the §3.2 namespace status rules plus the fixed 502 row
 * for `STORE_SIGNATURE_INVALID`; the config patch and the local-install body
 * add `INVALID_BODY` (400). The route layer maps `code` onto the HTTP status
 * and copies `reason` / `path` into the error envelope's `details`.
 */

export const STORE_ERROR_CODES = [
  'UPSTREAM_STORE_FAILED',
  'STORE_SIGNATURE_INVALID',
  'PACKAGE_NOT_FOUND',
  'VERSION_NOT_FOUND',
  'PACKAGE_INVALID',
  'PACKAGE_INTEGRITY_FAILED',
  'PACKAGE_VERSION_CONFLICT',
  'PACKAGE_DEV_CONFLICT',
] as const

/** Every code a {@link StoreError} carries: the protocol codes plus `INVALID_BODY`. */
export type StoreErrorCode = ProtocolStoreErrorCode | 'INVALID_BODY'

/** Coded failure of the store domain (S-12). */
export class StoreError extends Error {
  readonly code: StoreErrorCode
  /** Inspection refusal of a `PACKAGE_INVALID` (an S-13 reason, e.g. `ARCHIVE`). */
  readonly reason: string | undefined
  /** Rejected body field of an `INVALID_BODY` (e.g. `url`). */
  readonly path: string | undefined

  constructor(code: StoreErrorCode, reason?: string, path?: string) {
    super(`store request failed: ${code}`)
    this.name = 'StoreError'
    this.code = code
    this.reason = reason
    this.path = path
  }
}
