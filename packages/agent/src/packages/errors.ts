/**
 * Error surface of the package domain (specs/packages「接口」): one class
 * carrying the five codes the installer and the HTTP routes map onto, plus
 * the `PACKAGE_INVALID` reason and the offending entry path.
 */

export const PACKAGE_ERROR_CODES = [
  'PACKAGE_INVALID',
  'PACKAGE_INTEGRITY_FAILED',
  'PACKAGE_VERSION_CONFLICT',
  'PACKAGE_DEV_CONFLICT',
  'PACKAGE_NOT_FOUND',
] as const
export type PackageErrorCode = (typeof PACKAGE_ERROR_CODES)[number]

/** Coded failure; `reason`/`path` accompany `PACKAGE_INVALID` refusals. */
export class PackageError extends Error {
  readonly code: PackageErrorCode
  readonly reason: string | undefined
  readonly path: string | undefined

  constructor(code: PackageErrorCode, message: string, reason?: string, path?: string) {
    super(message)
    this.name = 'PackageError'
    this.code = code
    this.reason = reason
    this.path = path
  }
}
