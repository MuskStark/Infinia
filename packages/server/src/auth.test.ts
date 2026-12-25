import Fastify from 'fastify'
import { describe, expect, it } from 'vitest'

import type { FastifyInstance } from 'fastify'

import { addBearerAuth, addHostGuard } from './auth.js'
import { installErrorHandler } from './errors.js'

const TOKEN = 't0k3n'

/** A bare instance with one protected route — the hook under test is the only guard. */
async function buildApp() {
  const app = Fastify()
  addBearerAuth(app, TOKEN)
  app.get('/api/v1/ping', async () => ({ ok: true }))
  app.get('/api/v1/health', async () => ({ status: 'ok' }))
  await app.ready()
  return app
}

async function statusOf(app: Awaited<ReturnType<typeof buildApp>>, url: string, token?: string): Promise<number> {
  const response = await app.inject({
    method: 'GET',
    url,
    headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
  })
  return response.statusCode
}

describe('bearer auth — an API path is recognised after percent-decoding', () => {
  it('protects the plain API path', async () => {
    const app = await buildApp()
    expect(await statusOf(app, '/api/v1/ping')).toBe(401)
    expect(await statusOf(app, '/api/v1/ping', TOKEN)).toBe(200)
  })

  it.each([
    ['one encoded letter', '/%61pi/v1/ping'],
    ['encoded slash', '/api%2Fv1/ping'],
    ['every letter encoded', '/%61%70%69/v1/ping'],
    ['encoded inside a segment', '/api/v%31/ping'],
    ['with a query string', '/%61pi/v1/ping?x=1'],
  ])('protects the API path reached as %s (%s)', async (_label, url) => {
    const app = await buildApp()
    // The request reaches a route only when the decoder is applied; a 404
    // is as good as a 401 there — what must never happen is a 200.
    const anonymous = await statusOf(app, url)
    expect(anonymous).not.toBe(200)
    expect(await statusOf(app, url, TOKEN)).not.toBe(401)
  })

  it('keeps GET /api/v1/health and static paths public', async () => {
    const app = await buildApp()
    expect(await statusOf(app, '/api/v1/health')).toBe(200)
    expect(await statusOf(app, '/%61pi/v1/health')).toBe(200)
  })

  it('keeps the inbound webhook hook public for POST and nothing else (S-11 R17)', async () => {
    const app = Fastify()
    addBearerAuth(app, TOKEN)
    app.post('/api/v1/hooks/wh_1', async () => ({ ok: true }))
    app.get('/api/v1/hooks/wh_1', async () => ({ ok: true }))
    await app.ready()
    // The hook authenticates with its HMAC signature, not the session token.
    const anonymousPost = await app.inject({ method: 'POST', url: '/api/v1/hooks/wh_1' })
    expect(anonymousPost.statusCode).toBe(200)
    // The exemption is the POST /api/v1/hooks/ prefix only.
    expect((await app.inject({ method: 'GET', url: '/api/v1/hooks/wh_1' })).statusCode).toBe(401)
    expect((await app.inject({ method: 'PUT', url: '/api/v1/hooks/wh_1' })).statusCode).toBe(401)
    expect((await app.inject({ method: 'POST', url: '/api/v1/ping' })).statusCode).toBe(401)
    expect((await app.inject({ method: 'POST', url: '/api/v1/webhooks' })).statusCode).toBe(401)
  })
})

describe('Host guard (a loopback deployment answers loopback names only)', () => {
  function guardedApp(token: string): FastifyInstance {
    const app = Fastify()
    installErrorHandler(app)
    addHostGuard(app)
    addBearerAuth(app, token)
    app.get('/api/v1/ping', async () => ({ ok: true }))
    return app
  }

  it('answers a loopback Host and refuses a rebound name', async () => {
    const app = guardedApp('t'.repeat(64))
    const headers = { authorization: `Bearer ${'t'.repeat(64)}` }
    for (const host of ['127.0.0.1:9381', 'localhost:9381', '[::1]:9381']) {
      const response = await app.inject({ url: '/api/v1/ping', headers: { ...headers, host } })
      expect(response.statusCode, host).toBe(200)
    }
    for (const host of ['r.evil.example:9381', '10.5.20.222:9381', 'infinia.local']) {
      const response = await app.inject({ url: '/api/v1/ping', headers: { ...headers, host } })
      expect(response.statusCode, host).toBe(403)
      expect(response.json().error.code, host).toBe('FORBIDDEN_HOST')
    }
  })
})
