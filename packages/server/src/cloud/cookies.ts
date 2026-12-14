import type { FastifyReply, FastifyRequest } from 'fastify'

/**
 * The portal cookie (specs/account R5): `infinia_portal=<token>`, HttpOnly
 * (the website's scripts never see it — they only ask `/auth/session`),
 * SameSite=Lax (sent on top-level navigations such as the link in a mail,
 * not on cross-site subrequests), 14 days. `Secure` is appended when the
 * public address is https.
 */

export const PORTAL_COOKIE = 'infinia_portal'
export const PORTAL_COOKIE_MAX_AGE_SEC = 1_209_600

function cookie(value: string, maxAge: number, secure: boolean): string {
  const suffix = secure ? '; Secure' : ''
  return `${PORTAL_COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${suffix}`
}

/** The `Set-Cookie` that opens a portal session. */
export function portalSetCookie(token: string, secure: boolean): string {
  return cookie(token, PORTAL_COOKIE_MAX_AGE_SEC, secure)
}

/** The `Set-Cookie` that ends it (an already-empty cookie, immediately expired). */
export function portalClearCookie(secure: boolean): string {
  return cookie('', 0, secure)
}

/** The portal token of the request's `Cookie` header, or `null`. */
export function portalTokenOf(request: FastifyRequest): string | null {
  const header = request.headers.cookie
  if (header === undefined) return null
  for (const part of header.split(';')) {
    const equals = part.indexOf('=')
    const name = equals === -1 ? part : part.slice(0, equals)
    if (name.trim() !== PORTAL_COOKIE) continue
    const value = equals === -1 ? '' : part.slice(equals + 1).trim()
    // A token is base64url and a dot, so it needs no percent-decoding.
    return /^[A-Za-z0-9_.-]+$/.test(value) ? value : null
  }
  return null
}

/** Opens the session on `reply` (a sign-in / sign-up response). */
export function setPortalCookie(reply: FastifyReply, token: string, secure: boolean): void {
  reply.header('set-cookie', portalSetCookie(token, secure))
}

/** Ends the session on `reply` (sign-out). */
export function clearPortalCookie(reply: FastifyReply, secure: boolean): void {
  reply.header('set-cookie', portalClearCookie(secure))
}
