import { CloudError } from '@infinia/v2-cloud'
import { OAuthRevokeBodySchema } from '@infinia/v2-protocol'
import type { FastifyInstance } from 'fastify'

import type { CloudRouteDeps } from '../app.js'
import { bearerTokenOf, clientIpOf, requirePortal } from '../guards.js'
import { AUTH_BODY_LIMIT_BYTES, invalidCloudBody } from './helpers.js'

/**
 * App authorization routes (specs/account「云端：应用授权」): the consent
 * endpoints the website's `/authorize` page calls, the token endpoint the app
 * exchanges its code (and later its refresh token) at, the idempotent revoke
 * and the account lookup a live access token opens. Only the consent
 * endpoints ride the portal cookie; the rest is public or bearer-tokened.
 */
export function registerOAuthRoutes(app: FastifyInstance, deps: CloudRouteDeps): void {
  // POST /api/v1/oauth/authorize — 200 {redirectTo} pointing at the loopback
  // callback with the one-use code (E10); R7's address check runs in the
  // service before the body schema (E11).
  app.post('/api/v1/oauth/authorize', async (request) => {
    const session = await requirePortal(request, deps, deps.publicUrl)
    const redirectTo = await deps.oauth.authorize({ accountId: session.account.id, ip: clientIpOf(request, deps.trustedProxies), body: request.body })
    return { redirectTo }
  })

  // POST /api/v1/oauth/authorize/deny — 200 {redirectTo} with
  // `error=access_denied`; no code is minted.
  app.post('/api/v1/oauth/authorize/deny', async (request) => {
    const session = await requirePortal(request, deps, deps.publicUrl)
    const redirectTo = await deps.oauth.deny({ accountId: session.account.id, ip: clientIpOf(request, deps.trustedProxies), body: request.body })
    return { redirectTo }
  })

  // POST /api/v1/oauth/token — 200 TokenSet; both grants dispatch in the
  // service behind the R4 per-address throttle (E10, E12, E13). The route
  // body cap is the pre-auth 64 KiB (specs/account R4 补), not the 20 MiB
  // upload limit the instance default carries.
  app.post(
    '/api/v1/oauth/token',
    { bodyLimit: AUTH_BODY_LIMIT_BYTES },
    async (request) => deps.oauth.token({ body: request.body, ip: clientIpOf(request, deps.trustedProxies) }),
  )

  // POST /api/v1/oauth/revoke — 204, idempotent (E14); the service treats an
  // unknown token as done, the route only validates the body's shape.
  app.post('/api/v1/oauth/revoke', async (request, reply) => {
    const parsed = OAuthRevokeBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidCloudBody(parsed.error)
    await deps.oauth.revoke(parsed.data.refreshToken)
    void reply.code(204).send()
  })

  // GET /api/v1/oauth/account — 200 Account behind `Authorization: Bearer`
  // (E10); a request without the header reads as the same 401 an unknown or
  // expired token gets.
  app.get('/api/v1/oauth/account', async (request) => {
    const bearer = bearerTokenOf(request)
    if (bearer === null) throw new CloudError('UNAUTHORIZED', 'a bearer access token is required')
    return deps.oauth.accountOfAccessToken(bearer)
  })
}
