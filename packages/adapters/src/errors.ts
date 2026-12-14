/**
 * Shared adapter error: a stable machine-readable `code` plus the developer
 * message, matching the codes the port interfaces document
 * (`'PATH_OUTSIDE_ROOT'`, `'PATH_CYCLE'`, `'NOT_FOUND'`,
 * `'SESSION_LOG_CORRUPT'`, `'SESSION_EXISTS'`). The message is prefixed with
 * the code, the same convention the protocol's testing `PortError` uses, so
 * core services can strip the prefix uniformly.
 */
export class AdapterError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(`${code}: ${message}`)
    this.name = 'AdapterError'
    this.code = code
  }
}
