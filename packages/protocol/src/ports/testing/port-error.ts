/**
 * Error type shared by the fake ports: a stable machine-readable `code` plus
 * the human message, matching the codes the port interfaces document (e.g.
 * `'PATH_OUTSIDE_ROOT'`, `'NOT_FOUND'`).
 */
export class PortError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(`${code}: ${message}`)
    this.name = 'PortError'
    this.code = code
  }
}
