import type { FastifyInstance } from 'fastify'

/**
 * Security headers of the cloud host (specs/account R20) and the CSP of every
 * HTML document it serves (specs/website R3). The CSP allows no inline
 * script: the website bootstraps its theme from the external
 * `/theme-init.js`, which is why that file loads first.
 */

export const API_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
}

export const SITE_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
  "font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"

/** `max-age` of the HSTS header on an https deployment: one year. */
const HSTS_MAX_AGE_SEC = 31_536_000

/**
 * Adds the headers to every response: the three API headers always, the CSP
 * on HTML, HSTS when the public address is https (sending it over plain http
 * is ignored by browsers but would pin a misconfigured host).
 */
export function addSecurityHeaders(app: FastifyInstance, secure: boolean): void {
  app.addHook('onSend', async (_request, reply, payload) => {
    for (const [name, value] of Object.entries(API_SECURITY_HEADERS)) reply.header(name, value)
    const contentType = reply.getHeader('content-type')
    if (typeof contentType === 'string' && contentType.includes('text/html')) {
      reply.header('content-security-policy', SITE_CSP)
    }
    if (secure) reply.header('strict-transport-security', `max-age=${HSTS_MAX_AGE_SEC}`)
    return payload
  })
}
