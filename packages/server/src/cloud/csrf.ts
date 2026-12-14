import type { FastifyRequest } from 'fastify'

import { ApiError } from '../errors.js'

/**
 * Cross-site request defense for cookie-authenticated writes (specs/account
 * R6): a browser sends the portal cookie on cross-site requests, so every
 * non-GET/HEAD request that rides the cookie must prove it came from the
 * site itself — its `Origin` header has to equal the configured public
 * address. A missing or different `Origin` is refused with 403. Requests
 * authenticated by a bearer token do not depend on this (a token is not
 * attached by browsers on its own).
 */

/** The scheme, host and port of an origin, normalised for comparison; '' when it does not parse. */
export function normalizeOrigin(value: string): string {
  try {
    return new URL(value).origin
  } catch {
    return ''
  }
}

/** `true` when the request's `Origin` names the public address itself. */
export function isPublicOrigin(origin: string | undefined, publicUrl: string): boolean {
  if (origin === undefined || origin === '' || publicUrl === '') return false
  const expected = normalizeOrigin(publicUrl)
  return expected !== '' && normalizeOrigin(origin) === expected
}

/** Methods that change state and so need the origin check. */
export function isWriteMethod(method: string): boolean {
  return method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS'
}

/** Throws `FORBIDDEN_ORIGIN` unless `request` is a read or comes from the public address. */
export function requireSameOrigin(request: FastifyRequest, publicUrl: string): void {
  if (!isWriteMethod(request.method)) return
  if (isPublicOrigin(request.headers.origin, publicUrl)) return
  throw new ApiError({
    code: 'FORBIDDEN_ORIGIN',
    message: 'cookie-authenticated writes must carry the Origin of the public address',
  })
}
