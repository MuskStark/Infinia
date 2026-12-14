import type { FastifyInstance } from 'fastify'

import type { CloudRouteDeps } from '../app.js'
import { portalTokenOf } from '../cookies.js'
import { requireAccount, requirePortal } from '../guards.js'

/**
 * The signed-in account's own resources (specs/account「云端：注册、登录与
 * 账号」second half): the profile, the publisher enrolment of R12, the
 * device list of R10 and — 〔2026-12-13 补 · 付费预留〕 — the store
 * entitlements of specs/store R27. Everything here rides the portal cookie,
 * except the entitlements read, which also accepts a device access token
 * (the desktop app reads its own grants).
 */
export function registerAccountRoutes(app: FastifyInstance, deps: CloudRouteDeps): void {
  // PATCH /api/v1/account — 200 Account (R2).
  app.patch('/api/v1/account', async (request) => {
    await requirePortal(request, deps, deps.publicUrl)
    return deps.accounts.updateAccount({ sessionToken: portalTokenOf(request), body: request.body })
  })

  // POST /api/v1/account/publisher — 200 Account, idempotent (R12).
  app.post('/api/v1/account/publisher', async (request) => {
    await requirePortal(request, deps, deps.publicUrl)
    return deps.accounts.enrolPublisher(portalTokenOf(request))
  })

  // GET /api/v1/account/devices — 200 {items, nextCursor:null} (R10).
  app.get('/api/v1/account/devices', async (request) => {
    await requirePortal(request, deps, deps.publicUrl)
    return { items: await deps.accounts.listDevices(portalTokenOf(request)), nextCursor: null }
  })

  // GET /api/v1/account/entitlements — 200 {items, nextCursor:null} (R27).
  app.get('/api/v1/account/entitlements', async (request) => {
    const auth = await requireAccount(request, deps, deps.publicUrl)
    return deps.entitlements.listForAccount(auth.account.id)
  })

  // DELETE /api/v1/account/devices/:id — 204 (R10).
  app.delete('/api/v1/account/devices/:id', async (request, reply) => {
    await requirePortal(request, deps, deps.publicUrl)
    const { id } = request.params as { id: string }
    await deps.accounts.revokeDevice({ sessionToken: portalTokenOf(request), deviceId: id })
    void reply.code(204).send()
  })
}
