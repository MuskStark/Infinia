import { CloudError } from '@infinia/v2-cloud'
import { Categories, type Category } from '@infinia/v2-protocol'
import type { FastifyInstance } from 'fastify'

import type { CloudRouteDeps } from '../app.js'
import { optionalAccount, throttle } from '../guards.js'
import { ifNoneMatchMatches, queryParamOf, sha256HexOf } from './helpers.js'

/**
 * The public store routes (specs/store「云端」first four rows, R15–R18,
 * R24–R25): the signed catalog with its `ETag` / 304 contract, the website's
 * plain list and entry, and the counted download with its integrity headers.
 * No authentication — browsing and downloading need no account; the reads
 * share one per-address throttle because only the route sees the address.
 */
export function registerStoreRoutes(app: FastifyInstance, deps: CloudRouteDeps): void {
  // GET /api/v1/store/catalog — 200 SignedCatalog + ETag; a matching
  // If-None-Match (a list or `*`) revalidates to 304 (R16, R24).
  app.get('/api/v1/store/catalog', async (request, reply) => {
    throttle(request, deps.limiter, 'storeRead', deps.trustedProxies)
    const envelope = await deps.store.issuer.issue()
    reply.header('etag', envelope.etag)
    if (ifNoneMatchMatches(request.headers['if-none-match'], envelope.etag)) {
      void reply.code(304).send()
      return
    }
    reply.header('cache-control', 'no-cache')
    void reply.code(200).send({ payload: envelope.payload, signature: envelope.signature })
  })

  // GET /api/v1/store/packages — the website's catalog page: plain entries,
  // no envelope (R25, E19). An off-enum or oversized parameter is 400
  // INVALID_QUERY; the service does the substring matching and the ordering.
  app.get('/api/v1/store/packages', async (request) => {
    const query = request.query as Record<string, unknown>
    const queryText = queryParamOf(query, 'query')
    const categoryText = queryParamOf(query, 'category')
    const filter: { query?: string; category?: Category } = {}
    if (queryText !== undefined) filter.query = queryText
    if (categoryText !== undefined) {
      const category = Categories.find((candidate) => candidate === categoryText)
      if (category === undefined) {
        throw new CloudError('INVALID_QUERY', `query parameter 'category' is not a package category`, {
          details: { path: 'category' },
        })
      }
      filter.category = category
    }
    return deps.store.listPublic(filter)
  })

  // GET /api/v1/store/packages/:id — one plain StoreEntry; drafts and unknown
  // ids read the same (R25).
  app.get('/api/v1/store/packages/:id', async (request) => {
    const { id } = request.params as { id: string }
    return deps.store.publicEntry(id)
  })

  // GET /api/v1/store/packages/:id/versions/:version/download — the bytes
  // with the R18 headers; each success counts (E17). A yanked version and a
  // package that is not on the shelf are the service's 404s. Free versions
  // download anonymously as always; a paid version needs the signed-in
  // account's entitlement (R27 〔2026-12-13 补 · 付费预留〕) — the service's
  // FORBIDDEN_ENTITLEMENT_REQUIRED is the 403.
  app.get('/api/v1/store/packages/:id/versions/:version/download', async (request, reply) => {
    throttle(request, deps.limiter, 'storeRead', deps.trustedProxies)
    const { id, version } = request.params as { id: string; version: string }
    const auth = await optionalAccount(request, deps, deps.publicUrl)
    const bytes = await deps.store.download(id, version, auth?.account.id ?? null)
    reply.header('content-type', 'application/octet-stream')
    reply.header('content-length', String(bytes.byteLength))
    reply.header('content-disposition', `attachment; filename="${id}-${version}.ipk"`)
    reply.header('x-infinia-package-sha256', sha256HexOf(bytes))
    void reply.code(200).send(Buffer.from(bytes))
  })
}
