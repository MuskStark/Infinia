import fastifyStatic from '@fastify/static'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'

import { isSpaDocumentPath } from '../static.js'
import { isApiRequestPath } from '../api-path.js'

/**
 * The website as the cloud host serves it (specs/website R24, R29): the
 * static bundle of `packages/website` from one directory, every GET/HEAD
 * document path answered by `index.html` because routing happens in the
 * browser. Nothing is injected into the HTML — the site reads its
 * configuration from `GET /api/v1/site/config` — so the document satisfies
 * the strict CSP of `security.ts` as built.
 */

/**
 * Cache policy: the hashed files under `assets/` are immutable for a year;
 * the document and the unhashed `theme-init.js` are never cached, so a
 * redeployment is seen on the next navigation.
 */
export function cacheControlOf(filePath: string): string {
  return /[\\/]assets[\\/]/.test(filePath) ? 'public, max-age=31536000, immutable' : 'no-store'
}

export function registerStaticSite(app: FastifyInstance, root: string): void {
  app.register(fastifyStatic, {
    root,
    index: 'index.html',
    // Resolved against the disk per request, so a redeployed bundle's new
    // hashed names are served without a restart.
    wildcard: true,
    // @fastify/static hands the reply (not the raw response) to setHeaders.
    setHeaders(res, filePath) {
      res.header('cache-control', cacheControlOf(filePath))
    },
  })
}

/**
 * The SPA fallback for the not-found handler: a GET/HEAD outside `/api/`
 * whose last segment has no extension gets the document. Resolves `false`
 * when the request is not such a path (a missing asset or an API route 404s).
 */
export function answerWithDocument(request: FastifyRequest, reply: FastifyReply): boolean {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false
  if (isApiRequestPath(request.url) || !isSpaDocumentPath(request.url)) return false
  void reply.sendFile('index.html')
  return true
}
