/*
 * Store error-code copy mapping (specs/web R130/E249, card R10.22): the
 * server answers coded envelopes with English developer messages, and the UI
 * never shows those — every code maps to an `app.store.error.<CODE>` i18n
 * key, anything unknown falls back to one generic line.
 */
import { ApiError } from '@infinia/v2-client'
import type { TFunction } from 'i18next'

/**
 * The store-route error codes with dedicated copy (specs/store 接口表 plus
 * the cloud-not-configured gate). A code outside this list renders the
 * generic line instead of a raw key.
 */
export const STORE_ERROR_CODES: readonly string[] = [
  'UPSTREAM_STORE_FAILED',
  'STORE_SIGNATURE_INVALID',
  'UNPROCESSABLE_CLOUD_UNCONFIGURED',
  'PACKAGE_NOT_FOUND',
  'VERSION_NOT_FOUND',
  'PACKAGE_INTEGRITY_FAILED',
  'PACKAGE_INVALID',
  'PACKAGE_VERSION_CONFLICT',
  'PACKAGE_DEV_CONFLICT',
  'FORBIDDEN_ENTITLEMENT_REQUIRED',
  'INVALID_BODY',
]

/** The `code` of an error envelope, when the failure carries one. */
export function storeErrorCodeOf(error: unknown): string | null {
  return error instanceof ApiError ? error.code : null
}

/** The localized line for one code; unknown codes take the generic line. */
export function storeErrorTextOfCode(code: string, t: TFunction): string {
  if (STORE_ERROR_CODES.includes(code)) {
    const key = `app.store.error.${code}`
    // Error codes are data, not literal keys; the list above gates the lookup
    // (same shape as the account card's accountErrorLine).
    return (t as (key: string) => string)(key)
  }
  return t('app.store.error.generic')
}

/** The localized line for a thrown failure (query / mutation catch blocks). */
export function storeErrorTextOf(error: unknown, t: TFunction): string {
  const code = storeErrorCodeOf(error)
  return code === null ? t('app.store.error.generic') : storeErrorTextOfCode(code, t)
}
