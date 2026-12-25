/// <reference types="node" />

import { timingSafeEqual } from 'node:crypto'

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'

import { isApiRequestPath } from './api-path.js'
import { ApiError, sendError } from './errors.js'

/**
 * Bearer-token authentication (plan §3.1, S-15 R1): every `/api/v1` route
 * requires `Authorization: Bearer <token>` except `GET /api/v1/health`. The
 * token arrives through the composition root (`INFINIA_TOKEN`), never from
 * configuration files. Static assets outside `/api/v1` are not protected —
 * they are the SPA bundle itself.
 */

const HEALTH_PATH = '/api/v1/health'
/** The inbound webhook hook authenticates with its HMAC signature instead (S-11 R17). */
const HOOK_PATH_PREFIX = '/api/v1/hooks/'
const BEARER_PATTERN = /^Bearer\s+(.+)$/

/** Constant-time comparison; the length leaks, the content does not. */
function tokensEqual(candidate: string, expected: string): boolean {
  const left = Buffer.from(candidate, 'utf8')
  const right = Buffer.from(expected, 'utf8')
  if (left.length !== right.length) {
    timingSafeEqual(right, right)
    return false
  }
  return timingSafeEqual(left, right)
}

function extractBearerToken(header: string | undefined): string | null {
  if (header === undefined) return null
  const match = BEARER_PATTERN.exec(header)
  return match === null ? null : (match[1] ?? null)
}

/**
 * Only `/api/v1` routes are protected (S-15 R1): static assets and SPA
 * fallback paths are the public bundle. Health is the only other exempt API
 * route (GET/HEAD only). OPTIONS is exempt so that CORS preflights — which
 * never carry Authorization — are answered by the CORS plugin regardless of
 * hook registration order. The inbound webhook hook (`POST /api/v1/hooks/…`,
 * S-11 R17〔2026-12-14 补〕) is exempt too: it authenticates with its
 * `x-infinia-signature` HMAC instead of the session token.
 */
function isExempt(method: string, url: string): boolean {
  if (!isApiRequestPath(url)) return true
  if (method === 'OPTIONS') return true
  const pathname = decodePathname(url)
  if (method === 'POST' && pathname.startsWith(HOOK_PATH_PREFIX)) return true
  if (method !== 'GET' && method !== 'HEAD') return false
  return pathname === HEALTH_PATH
}

function decodePathname(url: string): string {
  const queryAt = url.indexOf('?')
  const pathname = queryAt === -1 ? url : url.slice(0, queryAt)
  try {
    return decodeURIComponent(pathname)
  } catch {
    return pathname
  }
}

/**
 * Builds the `onRequest` hook enforcing bearer auth. Missing or mismatched
 * tokens answer 401 `UNAUTHORIZED` in the error envelope. The hook is async:
 * Fastify v5 treats sync two-argument hooks as promise hooks and a `void`
 * return would stall the lifecycle.
 */
export function createBearerAuthHook(token: string) {
  return async function bearerAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    if (isExempt(request.method, request.url)) return
    const presented = extractBearerToken(request.headers.authorization)
    if (presented === null || !tokensEqual(presented, token)) {
      sendError(
        reply,
        new ApiError({
          code: 'UNAUTHORIZED',
          message: 'Missing or invalid bearer token.',
        }),
      )
    }
  }
}

/**
 * A loopback deployment is reachable by name only as a local address. A page
 * on another site can point a hostname of its own at 127.0.0.1 (DNS
 * rebinding): its requests then look same-origin to the browser, so CORS
 * never applies, and the page served at that name would carry the host
 * token. Every request whose `Host` is not a loopback name is refused.
 */
const LOOPBACK_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i

/** True when the `Host` header names this machine's loopback interface. */
export function isLoopbackHostHeader(host: string | undefined): boolean {
  return host !== undefined && LOOPBACK_HOST.test(host)
}

/** Registers the Host guard for a loopback deployment on the instance. */
export function addHostGuard(app: FastifyInstance): void {
  app.addHook('onRequest', async (request, reply) => {
    if (isLoopbackHostHeader(request.headers.host)) return
    sendError(
      reply,
      new ApiError({
        code: 'FORBIDDEN_HOST',
        message: 'Requests must address the local service by a loopback host.',
      }),
    )
  })
}

/** Registers the bearer auth hook on the instance. */
export function addBearerAuth(app: FastifyInstance, token: string): void {
  app.addHook('onRequest', createBearerAuthHook(token))
}
