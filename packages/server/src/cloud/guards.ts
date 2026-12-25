import { type AccountRow, type AccountService, type OAuthService, type RateLimiter, throttleOf } from '@infinia/v2-cloud'
import type { Account } from '@infinia/v2-protocol'
import type { FastifyReply, FastifyRequest } from 'fastify'

import { ApiError } from '../errors.js'
import { clearPortalCookie, portalTokenOf, setPortalCookie } from './cookies.js'
import { isPublicOrigin, requireSameOrigin } from './csrf.js'
import { isIP } from 'node:net'

/**
 * Authentication guards and request helpers of the cloud host (card R10.14;
 * specs/account R6, R19, R21). Three kinds of route: public, "portal" (the
 * website's cookie) and "portal or token" (the cookie, or the access token of
 * a signed-in desktop app). A cookie-authenticated write additionally has to
 * come from the public origin — the cross-site defense of R6.
 */

/** The two services the guards consult. */
export interface CloudServices {
  accounts: AccountService
  oauth: OAuthService
}

/** Who a request proved to be, and how. */
export interface CloudAuth {
  account: Account
  via: 'portal' | 'token'
}

/** The bearer token of the request, or `null` when there is none. */
export function bearerTokenOf(request: FastifyRequest): string | null {
  const header = request.headers.authorization
  if (header === undefined) return null
  return /^Bearer\s+(\S+)$/i.exec(header)?.[1] ?? null
}

/**
 * The source address the throttles and the audit trail key on. Behind the
 * CDN every request carries the address the CDN saw (`CF-Connecting-IP`,
 * which the CDN overwrites and a client cannot forge through it);
 * `X-Forwarded-For` is not trusted, because a client may put anything at its
 * left. A request that reaches the service without the CDN keeps the socket
 * peer address Fastify resolved.
 */
export function clientIpOf(request: FastifyRequest): string {
  const cdn = request.headers['cf-connecting-ip']
  return typeof cdn === 'string' && isNet(cdn) ? cdn : request.ip
}

/** True for a literal IPv4 or IPv6 address (bracketed IPv6 included). */
function isNet(value: string): boolean {
  return isIP(value.replace(/^\[|\]$/g, '')) !== 0
}

/**
 * The portal session of the request: 401 when the cookie is missing or
 * expired, 403 when a write does not carry the public origin.
 */
export async function requirePortal(
  request: FastifyRequest,
  services: CloudServices,
  publicUrl: string,
): Promise<{ account: Account; row: AccountRow; digest: string }> {
  const session = await services.accounts.requireSession(portalTokenOf(request))
  requireSameOrigin(request, publicUrl)
  return session
}

/** The signed-in account behind a cookie or a bearer token; 401 when there is neither. */
export async function requireAccount(request: FastifyRequest, services: CloudServices, publicUrl: string): Promise<CloudAuth> {
  const bearer = bearerTokenOf(request)
  if (bearer !== null) return { account: await services.oauth.accountOfAccessToken(bearer), via: 'token' }
  const session = await requirePortal(request, services, publicUrl)
  return { account: session.account, via: 'portal' }
}

/**
 * The account of a request that may also be anonymous (specs/store R27
 * 〔2026-12-13 补 · 付费预留〕): a bearer token or portal cookie is resolved and
 * a bad one still fails (never silently downgrade to anonymous); a request
 * with neither reads as `null`. Used by the package download, where `free`
 * versions need no account and a `paid` version needs one.
 */
export async function optionalAccount(request: FastifyRequest, services: CloudServices, publicUrl: string): Promise<CloudAuth | null> {
  const bearer = bearerTokenOf(request)
  if (bearer !== null) return { account: await services.oauth.accountOfAccessToken(bearer), via: 'token' }
  if (portalTokenOf(request) !== null) {
    const session = await requirePortal(request, services, publicUrl)
    return { account: session.account, via: 'portal' }
  }
  return null
}

/**
 * 403 unless the account carries the admin role. Deliberately UNUSED by the
 * current routes (〔2026-12-13 补 · 代码审查〕): specs/store R23 and
 * specs/account「不做」put every management operation on the command line
 * (`infinia cloud admin …` / `infinia cloud audit`, direct store access),
 * and there are no admin HTTP routes. The admin role's only online effect is
 * the catalog's `publisher.verified` badge (specs/store R15) — it grants no
 * route powers (R19: an admin is not the owner). Use this guard only if a
 * dated spec revision adds an admin HTTP surface.
 */
export function requireAdmin(row: AccountRow): void {
  if (!row.isAdmin) throw new ApiError({ code: 'FORBIDDEN_ADMIN_REQUIRED', message: 'admin role required' })
}

/**
 * Counts a hit for `policy` (specs/account R4, specs/store R24) under the
 * source address — and `keyPart`, e.g. the email of a failed sign-in — and
 * throws the `RATE_LIMITED` refusal (with `Retry-After`) when the limit is
 * gone by.
 */
export function throttle(request: FastifyRequest, limiter: RateLimiter, policy: string, keyPart?: string): void {
  const key = keyPart === undefined ? clientIpOf(request) : `${clientIpOf(request)}|${keyPart}`
  const refusal = throttleOf(limiter.hit(policy, key))
  if (refusal !== null) throw refusal
}

/** Opens the portal session on the response (sign-in, sign-up), or ends it (`null`). */
export function sendPortalCookie(reply: FastifyReply, token: string | null, secure: boolean): void {
  if (token === null) clearPortalCookie(reply, secure)
  else setPortalCookie(reply, token, secure)
}

/** `true` when a cross-origin request names the public address — the cloud's only allowed origin. */
export function isAllowedCloudOrigin(origin: string | undefined, publicUrl: string): boolean {
  return isPublicOrigin(origin, publicUrl)
}
