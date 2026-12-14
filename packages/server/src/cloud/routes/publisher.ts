import type { FastifyInstance, preParsingHookHandler } from 'fastify'

import type { CloudRouteDeps } from '../app.js'
import { requireAccount } from '../guards.js'
import { changelogParamOf, packageBytesOf, requirePackageMediaType } from './helpers.js'

/**
 * The upload route's parsing guard, at Fastify's route-hook type so it runs
 * before the body parser: a wrong `Content-Type` becomes the card's 400
 * INVALID_BODY instead of a transport 415. Everything else passes through.
 */
const passThroughPackageMediaType: preParsingHookHandler = (request, _reply, payload, done) => {
  requirePackageMediaType(request)
  done(null, payload)
}

/**
 * The publisher routes (specs/store「云端」rows five to eleven, R19–R22): the
 * package a publisher owns, its versions, and the shelf changes. Every route
 * accepts the portal cookie or a bearer access token; the service itself
 * judges publisher rights and ownership (R19), so the routes only carry the
 * caller's account id and the request across.
 */
export function registerPublisherRoutes(app: FastifyInstance, deps: CloudRouteDeps): void {
  // GET /api/v1/store/publisher/packages — the caller's own packages (R19).
  app.get('/api/v1/store/publisher/packages', async (request) => {
    const auth = await requireAccount(request, deps, deps.publicUrl)
    return deps.store.listPublisherPackages(auth.account.id)
  })

  // POST /api/v1/store/publisher/packages — 201 PublisherPackage; the id
  // grammar and the uniqueness live in the service (R20, E15).
  app.post('/api/v1/store/publisher/packages', async (request, reply) => {
    const auth = await requireAccount(request, deps, deps.publicUrl)
    const created = await deps.store.createPackage({ accountId: auth.account.id, body: request.body })
    void reply.code(201).send(created)
  })

  // PATCH /api/v1/store/publisher/packages/:id — 200 PublisherPackage; an
  // empty patch is the body schema's refusal (R19).
  app.patch('/api/v1/store/publisher/packages/:id', async (request) => {
    const auth = await requireAccount(request, deps, deps.publicUrl)
    const { id } = request.params as { id: string }
    return deps.store.updatePackage({ accountId: auth.account.id, packageId: id, body: request.body })
  })

  // POST /api/v1/store/publisher/packages/:id/versions?changelog= — the body
  // is the `.ipk` itself (R21). The media-type guard runs before parsing so a
  // wrong Content-Type reads as 400 INVALID_BODY; the 20 MiB cap is the
  // host's body limit, surfaced by the error handler as PAYLOAD_TOO_LARGE.
  app.post(
    '/api/v1/store/publisher/packages/:id/versions',
    { preParsing: passThroughPackageMediaType },
    async (request, reply) => {
      const auth = await requireAccount(request, deps, deps.publicUrl)
      const { id } = request.params as { id: string }
      const version = await deps.store.uploadVersion({
        accountId: auth.account.id,
        packageId: id,
        bytes: packageBytesOf(request),
        changelog: changelogParamOf(request),
      })
      void reply.code(201).send(version)
    },
  )

  // POST /api/v1/store/publisher/packages/:id/publish — 200; R22's empty
  // refusal and the suspended guard are the service's.
  app.post('/api/v1/store/publisher/packages/:id/publish', async (request) => {
    const auth = await requireAccount(request, deps, deps.publicUrl)
    const { id } = request.params as { id: string }
    return deps.store.publish(auth.account.id, id)
  })

  // POST /api/v1/store/publisher/packages/:id/unpublish — back to draft (R22).
  app.post('/api/v1/store/publisher/packages/:id/unpublish', async (request) => {
    const auth = await requireAccount(request, deps, deps.publicUrl)
    const { id } = request.params as { id: string }
    return deps.store.unpublish(auth.account.id, id)
  })

  // POST …/versions/:version/yank — 200; the version stops installing (E17).
  app.post('/api/v1/store/publisher/packages/:id/versions/:version/yank', async (request) => {
    const auth = await requireAccount(request, deps, deps.publicUrl)
    const { id, version } = request.params as { id: string; version: string }
    return deps.store.yank(auth.account.id, id, version)
  })

  // POST …/versions/:version/unyank — 200; the version is installable again.
  app.post('/api/v1/store/publisher/packages/:id/versions/:version/unyank', async (request) => {
    const auth = await requireAccount(request, deps, deps.publicUrl)
    const { id, version } = request.params as { id: string; version: string }
    return deps.store.unyank(auth.account.id, id, version)
  })
}
