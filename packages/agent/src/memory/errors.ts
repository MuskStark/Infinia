/**
 * Memory-domain error surface (specs/memory/SPEC.md): `MEMORY_NOT_FOUND`
 * (update/delete on an id outside the visible universe, 404 on HTTP),
 * `INVALID_BODY`/`INVALID_QUERY` (schema rejections carrying the offending
 * field) and `WORKSPACE_UNBOUND` (tool-side project access without a bound
 * workspace — the HTTP layer maps it to `UNPROCESSABLE_WORKSPACE_UNBOUND`).
 */

export type MemoryErrorCode = 'MEMORY_NOT_FOUND' | 'INVALID_BODY' | 'INVALID_QUERY' | 'WORKSPACE_UNBOUND'

/** Coded failure; `path` names the offending field for `INVALID_*` codes. */
export class MemoryError extends Error {
  readonly code: MemoryErrorCode
  readonly path: string | undefined

  constructor(code: MemoryErrorCode, message: string, path?: string) {
    super(message)
    this.name = 'MemoryError'
    this.code = code
    this.path = path
  }
}

/**
 * First offending field of a zod parse failure (`details.path`, S-15 R6);
 * strict objects report unknown keys on the object level via `keys`.
 */
export function firstMemoryIssuePath(error: { issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; keys?: ReadonlyArray<string> }> }): string {
  const issue = error.issues[0]
  if (issue === undefined) return 'body'
  if (issue.path.length > 0) return issue.path.map((part) => String(part)).join('.')
  const unknownKey = issue.keys?.[0]
  return unknownKey !== undefined ? unknownKey : 'body'
}
