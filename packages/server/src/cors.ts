import cors from '@fastify/cors'

import type { FastifyCorsOptions, OriginFunction } from '@fastify/cors'
import type { FastifyInstance } from 'fastify'

/**
 * CORS policy (plan §3.1, S-15 global conventions): by default only loopback
 * origins (`http://localhost|127.0.0.1|[::1]:<any port>`) and the desktop
 * shell origin `app://shell` are allowed. `INFINIA_CORS_EXTRA_ORIGINS` is
 * appended by the composition root through the `extraOrigins` construction
 * argument as exact origin matches. Disallowed origins get no CORS headers,
 * which is how browsers reject them.
 */

const SHELL_ORIGIN = 'app://shell'
const LOOPBACK_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|::1)(:\d+)?$/i

const ALLOWED_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']

export function isAllowedOrigin(origin: string, extraOrigins: readonly string[]): boolean {
  if (origin === SHELL_ORIGIN) return true
  if (LOOPBACK_ORIGIN.test(origin)) return true
  return extraOrigins.includes(origin)
}

/**
 * Requests without an Origin header (curl, the desktop shell's main process)
 * need no CORS decision: withhold the header and let the request through.
 */
export function createCorsOptions(extraOrigins: readonly string[]): FastifyCorsOptions {
  const origin: OriginFunction = (origin, cb) => {
    if (origin === undefined || origin === '') {
      cb(null, false)
      return
    }
    cb(null, isAllowedOrigin(origin, extraOrigins))
  }
  return { origin, methods: ALLOWED_METHODS }
}

/** Registers the CORS plugin with the policy above on the instance. */
export function addCors(
  app: FastifyInstance,
  extraOrigins: readonly string[],
): FastifyInstance {
  return app.register(cors, createCorsOptions(extraOrigins))
}
