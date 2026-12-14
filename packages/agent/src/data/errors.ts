/**
 * Coded errors of the data domain (specs/settings R41, specs/http 路由表
 * 「数据」rows). The HTTP layer maps `code` onto the S-15 envelope; codes are
 * named to land in the prefix/suffix status namespaces (UNPROCESSABLE_ → 422,
 * UPSTREAM_ → 502, *_NOT_FOUND → 404).
 */

export type DataErrorCode =
  | 'INVALID_BODY'
  | 'UNPROCESSABLE_TARGET_UNCONFIGURED'
  | 'UNPROCESSABLE_BACKUP_DIRECTORY'
  | 'UNPROCESSABLE_BACKUP_INVALID'
  | 'UNPROCESSABLE_DATA_DIRECTORY'
  | 'UPSTREAM_TARGET_FAILED'
  | 'TARGET_NOT_FOUND'

/** Error with a stable machine-readable `code` (and offending `path`). */
export class DataError extends Error {
  readonly code: DataErrorCode
  readonly path: string | undefined

  constructor(code: DataErrorCode, message: string, path?: string) {
    super(message)
    this.name = 'DataError'
    this.code = code
    this.path = path
  }
}
