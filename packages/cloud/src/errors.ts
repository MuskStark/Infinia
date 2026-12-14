import { httpStatusOf } from '@infinia/v2-protocol'

/** Field-level detail of a refusal (`reason` of a package, `path` of a body field). */
export type CloudErrorDetails = Record<string, string | number>

export interface CloudErrorOptions {
  details?: CloudErrorDetails
  /** Seconds the client should wait; presence marks the error as a 429. */
  retryAfterSec?: number
}

/**
 * The refusal a cloud domain service raises. The HTTP host (card R10.14)
 * turns it into the plan §3.2 envelope — `code`, the status the protocol's
 * error table gives that code, `details`, and `Retry-After` for a throttle —
 * so a service never spells out a status or a header itself.
 */
export class CloudError extends Error {
  readonly code: string
  readonly status: number
  readonly details: CloudErrorDetails | undefined
  readonly retryAfterSec: number | undefined

  constructor(code: string, message: string, options: CloudErrorOptions = {}) {
    super(message)
    this.name = 'CloudError'
    this.code = code
    this.status = options.retryAfterSec !== undefined ? 429 : httpStatusOf(code)
    this.details = options.details
    this.retryAfterSec = options.retryAfterSec
  }
}

/** `true` for any error an external caller handed back that is a {@link CloudError}. */
export function isCloudError(error: unknown): error is CloudError {
  return error instanceof CloudError
}
