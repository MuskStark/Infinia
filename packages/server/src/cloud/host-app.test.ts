import { CLOUD_RATE_POLICIES, CloudError, type AccountService, type OAuthService, RateLimiter } from '@infinia/v2-cloud'
import { type Account, FakeClock, type SiteConfig } from '@infinia/v2-protocol'
import Fastify from 'fastify'
import type { FastifyInstance } from 'fastify'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { ApiError } from '../errors.js'
import { createCloudApp, type CloudRouteDeps } from './app.js'
import { bearerTokenOf, clientIpOf, requireAccount, requireAdmin, requirePortal, sendPortalCookie, throttle } from './guards.js'
import { API_SECURITY_HEADERS } from './security.js'
import { LOOPBACK_TRUSTED_PROXIES } from './trusted-proxies.js'

const PUBLIC = 'https://infinia.app'
const ACCOUNT: Account = {
  id: 'acc_000000000001',
  email: 'me@example.com',
  displayName: 'Me',
  avatarUrl: null,
  emailVerified: true,
  isPublisher: true,
  createdAt: '2026-12-12T00:00:00.000Z',
}
const ROW = {
  id: ACCOUNT.id,
  email: ACCOUNT.email,
  passwordHash: 'scrypt$32768$8$1$s$h',
  displayName: ACCOUNT.displayName,
  avatarUrl: null,
  emailVerified: true,
  isAdmin: false,
  isPublisher: true,
  createdAt: ACCOUNT.createdAt,
}

const SITE: SiteConfig = {
  name: 'Infinia',
  origin: PUBLIC,
  docsUrl: null,
  repositoryUrl: null,
  supportEmail: null,
  businessEmail: null,
  mailConfigured: false,
  release: null,
}

function services() {
  return {
    accounts: {
      requireSession: async (token: string | null) => {
        if (token !== 'ps_session') throw new CloudError('UNAUTHORIZED', 'portal session required')
        return { account: ACCOUNT, row: ROW, digest: 'd'.repeat(64) }
      },
    } as unknown as AccountService,
    oauth: {
      accountOfAccessToken: async (token: string) => {
        if (token !== 'at_ok') throw new CloudError('UNAUTHORIZED', 'access token invalid')
        return ACCOUNT
      },
    } as unknown as OAuthService,
  }
}

function makeApp(options: { staticDir?: string; registerRoutes?: (app: FastifyInstance, deps: CloudRouteDeps) => void } = {}) {
  return createCloudApp({
    accounts: services().accounts,
    oauth: services().oauth,
    store: {} as CloudRouteDeps['store'],
    entitlements: {} as CloudRouteDeps['entitlements'],
    limiter: new RateLimiter(CLOUD_RATE_POLICIES, new FakeClock(0)),
    siteConfig: SITE,
    publicUrl: PUBLIC,
    secure: true,
    registerRoutes: options.registerRoutes ?? (() => {}),
    ...(options.staticDir === undefined ? {} : { staticDir: options.staticDir }),
  })
}

const roots: string[] = []
const apps: Array<ReturnType<typeof Fastify>> = []
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()))
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('guards', () => {
  function request(headers: Record<string, string> = {}, method = 'GET') {
    return { headers, method, ip: '203.0.113.7' } as never
  }

  it('reads the bearer token and the source address', () => {
    expect(bearerTokenOf(request({ authorization: 'Bearer at_ok' }))).toBe('at_ok')
    expect(bearerTokenOf(request({ authorization: 'bearer at_ok' }))).toBe('at_ok')
    expect(bearerTokenOf(request({ authorization: 'Basic abc' }))).toBeNull()
    expect(bearerTokenOf(request())).toBeNull()
    // The harness's address is not a trusted proxy: a forged CDN header loses.
    expect(clientIpOf(request({ 'cf-connecting-ip': '198.51.100.9' }), LOOPBACK_TRUSTED_PROXIES)).toBe('203.0.113.7')
    expect(clientIpOf(request(), LOOPBACK_TRUSTED_PROXIES)).toBe('203.0.113.7')
  })

  it('resolves a cookie session and a bearer token to the account', async () => {
    const service = services()
    const cookie = await requirePortal(request({ cookie: 'infinia_portal=ps_session' }), service, PUBLIC)
    expect(cookie.account.id).toBe(ACCOUNT.id)
    expect(cookie.digest).toBe('d'.repeat(64))
    expect(await requireAccount(request({ authorization: 'Bearer at_ok' }), service, PUBLIC)).toEqual({ account: ACCOUNT, via: 'token' })
    expect(await requireAccount(request({ cookie: 'infinia_portal=ps_session' }), service, PUBLIC)).toEqual({ account: ACCOUNT, via: 'portal' })
  })

  it('E21 refuses a cookie-authenticated write from another origin or without one', async () => {
    const service = services()
    for (const headers of [{ cookie: 'infinia_portal=ps_session', origin: 'https://evil.example' }, { cookie: 'infinia_portal=ps_session' }]) {
      await expect(requirePortal(request(headers, 'POST'), service, PUBLIC)).rejects.toMatchObject({ code: 'FORBIDDEN_ORIGIN' })
    }
    const own = await requirePortal(request({ cookie: 'infinia_portal=ps_session', origin: PUBLIC }, 'POST'), service, PUBLIC)
    expect(own.account.id).toBe(ACCOUNT.id)
  })

  it('answers 401 without a session or a token, before the origin check', async () => {
    await expect(requirePortal(request({ origin: PUBLIC }, 'POST'), services(), PUBLIC)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(requireAccount(request({ authorization: 'Bearer nope' }), services(), PUBLIC)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('separates the admin role and throttles per address', () => {
    expect(() => requireAdmin({ ...ROW, isAdmin: false })).toThrowError(ApiError)
    expect(() => requireAdmin({ ...ROW, isAdmin: true })).not.toThrow()
    const limiter = new RateLimiter({ token: { limit: 2, windowMs: 1000 } }, new FakeClock(0))
    throttle(request(), limiter, 'token', LOOPBACK_TRUSTED_PROXIES)
    throttle(request(), limiter, 'token', LOOPBACK_TRUSTED_PROXIES)
    expect(() => throttle(request(), limiter, 'token', LOOPBACK_TRUSTED_PROXIES)).toThrowError(CloudError)
    expect(() => throttle(request(), limiter, 'token', LOOPBACK_TRUSTED_PROXIES, 'a@b.co')).not.toThrow()
    try {
      throttle(request(), limiter, 'token', LOOPBACK_TRUSTED_PROXIES)
    } catch (error) {
      expect((error as CloudError).retryAfterSec).toBe(1)
    }
  })

  it('sets and clears the portal cookie', async () => {
    const app = Fastify()
    app.get('/open', (request, reply) => {
      sendPortalCookie(reply, 'ps_session', true)
      sendPortalCookie(reply, null, false)
      return { ip: clientIpOf(request, LOOPBACK_TRUSTED_PROXIES) }
    })
    const response = await app.inject('/open')
    expect(response.headers['set-cookie']).toEqual([
      'infinia_portal=ps_session; HttpOnly; SameSite=Lax; Path=/; Max-Age=1209600; Secure',
      'infinia_portal=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0',
    ])
    await app.close()
  })
})

describe('createCloudApp', () => {
  it('answers health with the version and the security headers', async () => {
    const app = makeApp()
    apps.push(app)
    const response = await app.inject('/api/v1/health')
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ status: 'ok', version: '0.0.0' })
    for (const [name, value] of Object.entries(API_SECURITY_HEADERS)) expect(response.headers[name]).toBe(value)
    expect(response.headers['strict-transport-security']).toBe('max-age=31536000')
  })

  it('hands the route groups their dependencies', async () => {
    let received: CloudRouteDeps | undefined
    const app = makeApp({
      registerRoutes: (instance, deps) => {
        received = deps
        instance.get('/api/v1/probe', async () => ({ publicUrl: deps.publicUrl, site: deps.siteConfig.name }))
      },
    })
    apps.push(app)
    expect((await app.inject('/api/v1/probe')).json()).toEqual({ publicUrl: PUBLIC, site: 'Infinia' })
    expect(received?.secure).toBe(true)
    expect(received?.limiter).toBeInstanceOf(RateLimiter)
  })

  it('accepts a binary body up to the package cap and names a larger one', async () => {
    const app = makeApp({
      registerRoutes: (instance) => {
        instance.post('/api/v1/upload', async (request) => ({ length: (request.body as Buffer).byteLength }))
      },
    })
    apps.push(app)
    const small = await app.inject({ method: 'POST', url: '/api/v1/upload', payload: Buffer.alloc(1024, 1), headers: { 'content-type': 'application/octet-stream' } })
    expect(small.json()).toEqual({ length: 1024 })
    const large = await app.inject({ method: 'POST', url: '/api/v1/upload', payload: Buffer.alloc(20 * 1024 * 1024 + 1), headers: { 'content-type': 'application/octet-stream' } })
    expect(large.statusCode).toBe(413)
    expect(large.json()).toEqual({ error: { code: 'PAYLOAD_TOO_LARGE', message: expect.any(String) } })
  })

  it('answers an unknown API route with the envelope, never with the site', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'infinia-cloud-app-'))
    roots.push(root)
    writeFileSync(path.join(root, 'index.html'), '<!doctype html><title>site</title>')
    const app = makeApp({ staticDir: root })
    apps.push(app)
    const missing = await app.inject('/api/v1/nothing')
    expect(missing.statusCode).toBe(404)
    expect(missing.json().error.code).toBe('ROUTE_NOT_FOUND')
    const page = await app.inject('/store')
    expect(page.statusCode).toBe(200)
    expect(page.body).toContain('site')
    expect(page.headers['content-security-policy']).toContain("default-src 'self'")
  })

  it('allows cross-origin calls from the public address only', async () => {
    const app = makeApp()
    apps.push(app)
    const foreign = await app.inject({ url: '/api/v1/health', headers: { origin: 'https://evil.example' } })
    expect(foreign.headers['access-control-allow-origin']).toBeUndefined()
    const own = await app.inject({ url: '/api/v1/health', headers: { origin: PUBLIC } })
    expect(own.headers['access-control-allow-origin']).toBe(PUBLIC)
    const preflight = await app.inject({ method: 'OPTIONS', url: '/api/v1/health', headers: { origin: PUBLIC, 'access-control-request-method': 'GET' } })
    expect(preflight.statusCode).toBe(204)
  })
})
