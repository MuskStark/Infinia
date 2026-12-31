import { type AccountService, type EntitlementService, type OAuthService, PACKAGE_MAX_BYTES, type PublisherStoreService, type RateLimiter } from '@infinia/v2-cloud'
import { type SiteConfig, SiteConfigSchema } from '@infinia/v2-protocol'
import Fastify from 'fastify'
import type { FastifyInstance } from 'fastify'

import { addSecurityHeaders } from './security.js'
import { isAllowedCloudOrigin } from './guards.js'
import { installCloudErrorHandler } from './errors.js'
import { answerWithDocument, registerStaticSite } from './static-site.js'
import { parseTrustedProxies, type TrustedProxies } from './trusted-proxies.js'

/**
 * The cloud host (card R10.14; specs/account, specs/store, specs/website):
 * one Fastify instance serving the cloud API (`/api/v1/...`) and, when a
 * website bundle is given, the official site from the same origin. Routes
 * are registered by the callback the composition root hands in
 * (`registerCloudRoutes`), so this factory owns only what every route
 * shares: the error envelope, the security headers and CSP, the single
 * allowed origin, the binary body for package uploads, and the site.
 */

/** What every cloud route group needs; built once by {@link createCloudApp}. */
export interface CloudRouteDeps {
  accounts: AccountService
  oauth: OAuthService
  store: PublisherStoreService
  /** Paid-download entitlements (specs/store R27 〔2026-12-13 补 · 付费预留〕). */
  entitlements: EntitlementService
  limiter: RateLimiter
  /** The answer of `GET /api/v1/site/config` (resolved once at boot). */
  siteConfig: SiteConfig
  /**
   * The release assets root (`<dataDir>/downloads`, specs/website R32);
   * omitted when the host was given no download root.
   */
  downloadsDir?: string
  /** The public address (`--origin`); '' when the host was given none. */
  publicUrl: string
  /** https deployment: Secure cookies and HSTS. */
  secure: boolean
  /**
   * The validated trusted-proxy set (specs/account R4 补 〔2026-12-30 补 ·
   * 安全审查〕): the peers whose forwarded headers may name the client.
   */
  trustedProxies: TrustedProxies
}

export interface CreateCloudAppOptions {
  accounts: CloudRouteDeps['accounts']
  oauth: CloudRouteDeps['oauth']
  store: CloudRouteDeps['store']
  entitlements: CloudRouteDeps['entitlements']
  limiter: RateLimiter
  /** `GET /api/v1/site/config`; validated with the protocol schema. */
  siteConfig: SiteConfig
  /** The release assets root (`<dataDir>/downloads`); omitted = no downloads route. */
  downloadsDir?: string
  /** The public address, e.g. `https://infinia.app`; '' when not configured. */
  publicUrl: string
  /** An https deployment sets Secure on the cookie and sends HSTS. */
  secure: boolean
  /** Registers the route groups on the instance (the composition root's). */
  registerRoutes: (app: FastifyInstance, deps: CloudRouteDeps) => void
  /** The built website; omitted = the API alone. */
  staticDir?: string
  /**
   * The trusted proxies (specs/account R4 补 〔2026-12-30 补 · 安全审查〕): a
   * comma-separated IP/CIDR list — the peers whose forwarded headers
   * (`CF-Connecting-IP`, `X-Forwarded-For`) may name the client. Omitted
   * reads as the loopback only. Fastify's `trustProxy` derives from this same
   * list, so `request.ip` (the resolved forwarded chain) and the guards'
   * identity follow one rule. An invalid entry throws at creation.
   */
  trustedProxies?: string
  /** Service version reported by `GET /api/v1/health`; `0.0.0` by default. */
  version?: string
}

/**
 * The one origin the cloud answers cross-origin: the public address itself.
 * The website is same-origin, so this only matters for a stale origin after a
 * migration; a host without `--origin` allows none.
 */
function addCloudCors(app: FastifyInstance, publicUrl: string): void {
  app.addHook('onRequest', async (request, reply) => {
    const origin = request.headers.origin
    if (origin === undefined) return
    if (request.method === 'OPTIONS') {
      // No cross-origin caller is expected: answer the preflight plainly.
      void reply.code(204).send()
      return
    }
    if (isAllowedCloudOrigin(origin, publicUrl)) {
      reply.header('access-control-allow-origin', origin)
      reply.header('vary', 'Origin')
    }
  })
}

export function createCloudApp(options: CreateCloudAppOptions): FastifyInstance {
  const siteConfig = SiteConfigSchema.parse(options.siteConfig)
  const trustedProxies = parseTrustedProxies(options.trustedProxies)
  const app = Fastify({
    logger: false,
    // The resolved client address (`request.ip`) follows the same trust rule
    // the guards apply to the CDN header: one configured list, two readers.
    trustProxy: [...trustedProxies.ranges],
    // Package uploads are the largest bodies (specs/store R21); anything
    // past the cap is Fastify's too-large error, mapped to PAYLOAD_TOO_LARGE.
    bodyLimit: PACKAGE_MAX_BYTES,
  })

  installCloudErrorHandler(app)
  addSecurityHeaders(app, options.secure)
  addCloudCors(app, options.publicUrl)

  // Package uploads arrive as raw bytes (specs/store「云端」表: the version
  // route's body is the `.ipk` itself).
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_request, body, done) => {
    done(null, body)
  })

  app.get('/api/v1/health', async () => ({ status: 'ok', version: options.version ?? '0.0.0' }))

  options.registerRoutes(app, {
    accounts: options.accounts,
    oauth: options.oauth,
    store: options.store,
    entitlements: options.entitlements,
    limiter: options.limiter,
    siteConfig,
    ...(options.downloadsDir === undefined ? {} : { downloadsDir: options.downloadsDir }),
    publicUrl: options.publicUrl,
    secure: options.secure,
    trustedProxies,
  })

  const siteHosted = options.staticDir !== undefined
  if (options.staticDir !== undefined) registerStaticSite(app, options.staticDir)

  app.setNotFoundHandler((request, reply) => {
    if (siteHosted && answerWithDocument(request, reply)) return
    reply.code(404).send({
      error: { code: 'ROUTE_NOT_FOUND', message: `No route for ${request.method} ${request.url}` },
    })
  })

  return app
}
