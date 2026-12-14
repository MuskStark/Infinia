/**
 * Shared leaf of the route-test fakes (session-test-support split 〔2026-12-04
 * 补〕, card C22): the coded domain error and the fixture constants every fake
 * file imports. Standalone on purpose — no imports from the sibling fake
 * modules, so they can require this file without cycles.
 */

/** Bearer token the test app authenticates with. */
export const TOKEN = 't0k3n'
/** Fixture timestamp every resource carries. */
export const T0 = '2026-12-03T08:00:00.000Z'

/** Coded domain error as the agent services raise them (`code` property). */
export class CodedError extends Error {
  readonly code: string
  readonly details: unknown

  constructor(code: string, message: string, details?: unknown) {
    super(message)
    this.name = 'CodedError'
    this.code = code
    this.details = details
  }
}
