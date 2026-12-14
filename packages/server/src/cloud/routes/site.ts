import type { FastifyInstance } from 'fastify'

import type { CloudRouteDeps } from '../app.js'

/**
 * The website's runtime configuration (specs/website R25): one public route
 * answering the `SiteConfig` resolved once when the host was composed — the
 * pages start by fetching it (and `/auth/session`) before they render.
 */
export function registerSiteRoutes(app: FastifyInstance, deps: CloudRouteDeps): void {
  // GET /api/v1/site/config — 200 SiteConfig.
  app.get('/api/v1/site/config', async () => deps.siteConfig)
}
