import type { FastifyInstance } from 'fastify'

import type { CloudRouteDeps } from '../app.js'
import { portalTokenOf } from '../cookies.js'
import { clientIpOf, requirePortal, sendPortalCookie, throttle } from '../guards.js'
import { AUTH_BODY_LIMIT_BYTES } from './helpers.js'

/**
 * Registration, sign-in/out and the mail-token routes (specs/account「云端：
 * 注册、登录与账号」). Bodies go to the service untouched — it validates them
 * against the protocol schemas and raises the `CloudError` the host renders —
 * and successful sign-ups / sign-ins open the portal cookie of R5. Every POST
 * carries the 64 KiB route body cap (specs/account R4 补 〔2026-12-29 补 ·
 * 安全审查〕): the instance limit is the package-upload 20 MiB, and an
 * anonymous route parsing megabytes in front of a per-IP throttle is free
 * amplification.
 */
export function registerAuthRoutes(app: FastifyInstance, deps: CloudRouteDeps): void {
  // POST /api/v1/auth/sign-up — 201 Account plus the portal cookie (E1).
  app.post('/api/v1/auth/sign-up', { bodyLimit: AUTH_BODY_LIMIT_BYTES }, async (request, reply) => {
    const { account, portalToken } = await deps.accounts.signUp({ body: request.body, ip: clientIpOf(request, deps.trustedProxies) })
    sendPortalCookie(reply, portalToken, deps.secure)
    void reply.code(201).send(account)
  })

  // POST /api/v1/auth/sign-in — 200 Account plus the portal cookie (E4).
  app.post('/api/v1/auth/sign-in', { bodyLimit: AUTH_BODY_LIMIT_BYTES }, async (request, reply) => {
    const { account, portalToken } = await deps.accounts.signIn({ body: request.body, ip: clientIpOf(request, deps.trustedProxies) })
    sendPortalCookie(reply, portalToken, deps.secure)
    void reply.send(account)
  })

  // POST /api/v1/auth/sign-out — 204, the cookie ends (E4; the R6 origin
  // check rides the portal guard, E21).
  app.post('/api/v1/auth/sign-out', { bodyLimit: AUTH_BODY_LIMIT_BYTES }, async (request, reply) => {
    await requirePortal(request, deps, deps.publicUrl)
    await deps.accounts.signOut(portalTokenOf(request))
    sendPortalCookie(reply, null, deps.secure)
    void reply.code(204).send()
  })

  // GET /api/v1/auth/session — `{account}` signed in and out alike (E4).
  app.get('/api/v1/auth/session', async (request) => ({
    account: await deps.accounts.sessionAccount(portalTokenOf(request)),
  }))

  // POST /api/v1/auth/verification/request — 202 {}; the route owns the R4
  // throttle because only it sees the source address (E7, E8).
  app.post('/api/v1/auth/verification/request', { bodyLimit: AUTH_BODY_LIMIT_BYTES }, async (request, reply) => {
    await requirePortal(request, deps, deps.publicUrl)
    throttle(request, deps.limiter, 'accountMail', deps.trustedProxies)
    await deps.accounts.requestVerification(portalTokenOf(request))
    void reply.code(202).send({})
  })

  // POST /api/v1/auth/verification/confirm — 200 Account (E7).
  app.post(
    '/api/v1/auth/verification/confirm',
    { bodyLimit: AUTH_BODY_LIMIT_BYTES },
    async (request) => deps.accounts.confirmVerification(request.body),
  )

  // POST /api/v1/auth/reset/request — 202 {} whether or not the account
  // exists (E9; R3's not-exposing lives in the service).
  app.post('/api/v1/auth/reset/request', { bodyLimit: AUTH_BODY_LIMIT_BYTES }, async (request, reply) => {
    await deps.accounts.requestReset({ body: request.body, ip: clientIpOf(request, deps.trustedProxies) })
    void reply.code(202).send({})
  })

  // POST /api/v1/auth/reset/confirm — 204; every other session dies (E9, R11).
  app.post(
    '/api/v1/auth/reset/confirm',
    { bodyLimit: AUTH_BODY_LIMIT_BYTES },
    async (request, reply) => {
      await deps.accounts.confirmReset(request.body)
      void reply.code(204).send()
    },
  )

  // POST /api/v1/auth/password — 204; the calling portal session survives (R11).
  app.post('/api/v1/auth/password', { bodyLimit: AUTH_BODY_LIMIT_BYTES }, async (request, reply) => {
    await requirePortal(request, deps, deps.publicUrl)
    await deps.accounts.changePassword({ sessionToken: portalTokenOf(request), body: request.body })
    void reply.code(204).send()
  })
}
