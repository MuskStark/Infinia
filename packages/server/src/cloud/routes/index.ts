import type { FastifyInstance } from 'fastify'

import type { CloudRouteDeps } from '../app.js'
import { registerAccountRoutes } from './account.js'
import { registerAuthRoutes } from './auth.js'
import { registerDownloadsRoutes } from './downloads.js'
import { registerOAuthRoutes } from './oauth.js'
import { registerPublisherRoutes } from './publisher.js'
import { registerSiteRoutes } from './site.js'
import { registerStoreRoutes } from './store.js'

/**
 * Every cloud API route group in one call (cards R10.15, R10.16): the
 * composition root hands this to `createCloudApp({ …, registerRoutes })`, so
 * the host skeleton owns the envelope, the security headers, the CORS and the
 * static site while these groups own the S-24 / S-12 / website routes.
 */
export function registerCloudRoutes(app: FastifyInstance, deps: CloudRouteDeps): void {
  registerAuthRoutes(app, deps)
  registerAccountRoutes(app, deps)
  registerOAuthRoutes(app, deps)
  registerSiteRoutes(app, deps)
  registerStoreRoutes(app, deps)
  registerPublisherRoutes(app, deps)
  // The mirrored release assets (specs/website R32); absent when the host
  // was given no download root.
  if (deps.downloadsDir !== undefined) registerDownloadsRoutes(app, deps.downloadsDir, deps.siteConfig.release?.version ?? null)
}
