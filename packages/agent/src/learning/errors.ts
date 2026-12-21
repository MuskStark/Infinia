import { LearningError, type LearningResponse } from '@infinia/v2-protocol'

import { headerValue } from './parse.js'

/**
 * The HTTP-level error classification (specs/happylearning R16): a 3xx
 * answer means the session token has expired and the platform redirected —
 * the message names the status and only the Location host name, never the
 * full redirect URL; any other non-2xx is a plain platform HTTP error. The
 * network-level codes (`PLATFORM_UNREACHABLE`, the 30 s timeout) and
 * `LEARNING_NOT_CONFIGURED` belong to the adapter and the server layer,
 * which construct the same {@link LearningError} over the port.
 */

export { LearningError, LearningErrorCodes } from '@infinia/v2-protocol'
export type { LearningErrorCode } from '@infinia/v2-protocol'

/** Host name of a Location header value; null when it is not a parsable absolute URL. */
function locationHost(location: string | undefined): string | null {
  if (location === undefined) return null
  try {
    return new URL(location).hostname
  } catch {
    return null
  }
}

/**
 * Classifies the HTTP layer of a platform response (specs/happylearning
 * R16): null for a 2xx status, SESSION_EXPIRED for a redirect (the message
 * carries the status and, when present, only the Location host name), and
 * PLATFORM_HTTP_ERROR with the status for every other non-2xx. The parse
 * functions throw this error before touching the body.
 */
export function learningErrorFromResponse(response: LearningResponse): LearningError | null {
  const { status } = response
  if (status >= 200 && status < 300) return null
  if (status >= 300 && status < 400) {
    const location = headerValue(response.headers, 'location')
    const host = locationHost(location)
    const detail =
      host !== null
        ? ` redirected to ${host}`
        : location !== undefined
          ? ' with a Location header outside any host'
          : ' without a Location header'
    return new LearningError(
      'SESSION_EXPIRED',
      `learning platform answered HTTP ${status}${detail}; the session token has expired, copy a fresh PASSKEY`,
    )
  }
  return new LearningError('PLATFORM_HTTP_ERROR', `learning platform answered HTTP ${status}`)
}
