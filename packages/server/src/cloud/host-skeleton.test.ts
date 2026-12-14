import { CloudError } from '@infinia/v2-cloud'
import Fastify from 'fastify'
import type { FastifyInstance } from 'fastify'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

import { ApiError } from '../errors.js'
import { PORTAL_COOKIE, portalClearCookie, portalSetCookie, portalTokenOf } from './cookies.js'
import { isPublicOrigin, requireSameOrigin } from './csrf.js'
import { installCloudErrorHandler } from './errors.js'
import { API_SECURITY_HEADERS, SITE_CSP, addSecurityHeaders } from './security.js'
import { answerWithDocument, registerStaticSite } from './static-site.js'

const TOKEN = 'ps_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
const PUBLIC = 'https://infinia.app'

describe('portal cookie (S-24 R5)', () => {
  it('issues the HttpOnly SameSite=Lax cookie for 14 days', () => {
    expect(portalSetCookie(TOKEN, false)).toBe(`${PORTAL_COOKIE}=${TOKEN}; HttpOnly; SameSite=Lax; Path=/; Max-Age=1209600`)
  })

  it('adds Secure on an https deployment and expires the cookie on sign-out', () => {
    expect(portalSetCookie(TOKEN, true)).toBe(`${PORTAL_COOKIE}=${TOKEN}; HttpOnly; SameSite=Lax; Path=/; Max-Age=1209600; Secure`)
    expect(portalClearCookie(true)).toBe(`${PORTAL_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Secure`)
  })

  it('reads the token out of a Cookie header among other cookies', async () => {
    const app = Fastify()
    app.get('/', (request) => ({ token: portalTokenOf(request) }))
    const withToken = await app.inject({ url: '/', headers: { cookie: `other=1; ${PORTAL_COOKIE}=${TOKEN}; third=x` } })
    expect(withToken.json()).toEqual({ token: TOKEN })
    expect((await app.inject({ url: '/', headers: { cookie: 'other=1' } })).json()).toEqual({ token: null })
    expect((await app.inject({ url: '/' })).json()).toEqual({ token: null })
    // A value outside the token alphabet is not handed to the session lookup.
    const odd = await app.inject({ url: '/', headers: { cookie: `${PORTAL_COOKIE}=a b c` } })
    expect(odd.json()).toEqual({ token: null })
    await app.close()
  })
})

describe('cross-site writes (S-24 R6, E21)', () => {
  function requestOf(method: string, origin?: string) {
    return { method, headers: origin === undefined ? {} : { origin } } as never
  }

  it('refuses a foreign Origin and a missing one', () => {
    expect(() => requireSameOrigin(requestOf('POST', 'https://evil.example'), PUBLIC)).toThrowError(ApiError)
    expect(() => requireSameOrigin(requestOf('POST'), PUBLIC)).toThrowError(
      expect.objectContaining({ code: 'FORBIDDEN_ORIGIN' }),
    )
    expect(() => requireSameOrigin(requestOf('DELETE', 'https://infinia.app.evil.example'), PUBLIC)).toThrowError(ApiError)
  })

  it('accepts the public address itself and never blocks reads', () => {
    expect(() => requireSameOrigin(requestOf('POST', PUBLIC), PUBLIC)).not.toThrow()
    expect(() => requireSameOrigin(requestOf('POST', 'https://INFINIA.app/'), PUBLIC)).not.toThrow()
    expect(() => requireSameOrigin(requestOf('GET', 'https://evil.example'), PUBLIC)).not.toThrow()
    expect(() => requireSameOrigin(requestOf('POST', 'https://evil.example'), '')).toThrowError(ApiError)
  })

  it('compares origins, not strings', () => {
    expect(isPublicOrigin('https://infinia.app:443', PUBLIC)).toBe(true)
    expect(isPublicOrigin('http://infinia.app', PUBLIC)).toBe(false)
    expect(isPublicOrigin('not a url', PUBLIC)).toBe(false)
    expect(isPublicOrigin(undefined, PUBLIC)).toBe(false)
  })
})

describe('security headers (S-24 R20, S-25 R3)', () => {
  async function makeApp(secure: boolean) {
    const app = Fastify()
    installCloudErrorHandler(app)
    addSecurityHeaders(app, secure)
    app.get('/api/plain', () => ({ ok: true }))
    app.get('/page', (_request, reply) => reply.type('text/html; charset=utf-8').send('<!doctype html><title>x</title>'))
    return app
  }

  it('puts the three API headers on every response and the CSP on HTML', async () => {
    const app = await makeApp(false)
    const api = await app.inject('/api/plain')
    for (const [name, value] of Object.entries(API_SECURITY_HEADERS)) expect(api.headers[name]).toBe(value)
    expect(api.headers['content-security-policy']).toBeUndefined()
    expect(api.headers['strict-transport-security']).toBeUndefined()
    const page = await app.inject('/page')
    expect(page.headers['content-security-policy']).toBe(SITE_CSP)
    expect(page.headers['x-frame-options']).toBe('DENY')
    await app.close()
  })

  it('sends HSTS only on an https deployment', async () => {
    const secure = await makeApp(true)
    expect((await secure.inject('/api/plain')).headers['strict-transport-security']).toBe('max-age=31536000')
    await secure.close()
  })

  it('states the CSP of S-25 R3', () => {
    expect(SITE_CSP).toBe(
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    )
  })
})

describe('cloud error handler', () => {
  async function makeApp() {
    const app = Fastify({ bodyLimit: 16 })
    installCloudErrorHandler(app)
    app.post('/refuse', () => {
      throw new CloudError('INVALID_BODY', 'email is required', { details: { path: 'email' } })
    })
    app.post('/throttle', () => {
      throw new CloudError('RATE_LIMITED', 'too many attempts', { retryAfterSec: 42 })
    })
    app.post('/sign', () => {
      throw new CloudError('UNPROCESSABLE_MAIL_UNCONFIGURED', 'mail is not configured')
    })
    app.post('/boom', () => {
      throw new Error('unexpected')
    })
    app.get('/api/nope', () => {
      throw new ApiError({ code: 'ROUTE_NOT_FOUND', message: 'no route' })
    })
    return app
  }

  it('answers a CloudError with its code, status, details and Retry-After', async () => {
    const app = await makeApp()
    const body = await app.inject({ method: 'POST', url: '/refuse', payload: {} })
    expect(body.statusCode).toBe(400)
    expect(body.json()).toEqual({ error: { code: 'INVALID_BODY', message: 'email is required', details: { path: 'email' } } })
    const throttle = await app.inject({ method: 'POST', url: '/throttle', payload: {} })
    expect(throttle.statusCode).toBe(429)
    expect(throttle.headers['retry-after']).toBe('42')
    expect(throttle.json()).toEqual({ error: { code: 'RATE_LIMITED', message: 'too many attempts' } })
    const unprocess = await app.inject({ method: 'POST', url: '/sign', payload: {} })
    expect(unprocess.statusCode).toBe(422)
    await app.close()
  })

  it('names the body transport errors of Fastify', async () => {
    const app = await makeApp()
    const malformed = await app.inject({ method: 'POST', url: '/refuse', payload: '{not json', headers: { 'content-type': 'application/json' } })
    expect(malformed.statusCode).toBe(400)
    expect(malformed.json().error.code).toBe('INVALID_BODY')
    expect(malformed.json().error.message).toContain('not valid JSON')
    const tooLarge = await app.inject({ method: 'POST', url: '/refuse', payload: 'x'.repeat(64), headers: { 'content-type': 'application/json' } })
    expect(tooLarge.statusCode).toBe(413)
    expect(tooLarge.json().error.code).toBe('PAYLOAD_TOO_LARGE')
    await app.close()
  })

  it('leaves the other errors to the shared handler', async () => {
    const app = await makeApp()
    const boom = await app.inject({ method: 'POST', url: '/boom', payload: {} })
    expect(boom.statusCode).toBe(500)
    // 〔2026-12-13 补 · 代码审查〕: the raw text of an uncoded 500 stays in
    // the server log; the cloud client sees the fixed message.
    expect(boom.json()).toEqual({ error: { code: 'INTERNAL', message: 'Internal server error' } })
    expect(boom.payload).not.toContain('unexpected')
    const missing = await app.inject('/api/nope')
    expect(missing.statusCode).toBe(404)
    expect(missing.json().error.code).toBe('ROUTE_NOT_FOUND')
    await app.close()
  })
})

describe('static website hosting (S-25 R24, R29)', () => {
  let root = ''
  let app: FastifyInstance | undefined

  afterAll(async () => {
    await app?.close()
    if (root !== '') rmSync(root, { recursive: true, force: true })
  })

  async function site() {
    if (app === undefined) {
      root = mkdtempSync(path.join(tmpdir(), 'infinia-site-'))
      mkdirSync(path.join(root, 'assets'))
      writeFileSync(path.join(root, 'index.html'), '<!doctype html><html><head></head><body>site</body></html>')
      writeFileSync(path.join(root, 'assets', 'a.1234.js'), 'console.log(1)')
      writeFileSync(path.join(root, 'theme-init.js'), '// theme')
      app = Fastify()
      installCloudErrorHandler(app)
      addSecurityHeaders(app, true)
      registerStaticSite(app, root)
      app.setNotFoundHandler((request, reply) => {
        if (answerWithDocument(request, reply)) return
        throw new ApiError({ code: 'ROUTE_NOT_FOUND', message: `No route for ${request.url}` })
      })
      await app.ready()
    }
    return app
  }

  it('serves the document at the root and on every client route, uncached, with the CSP', async () => {
    const instance = await site()
    for (const url of ['/', '/download', '/store/app.infinia.doc-tools', '/legal/terms']) {
      const response = await instance.inject(url)
      expect(response.statusCode).toBe(200)
      expect(response.body).toContain('site')
      expect(response.headers['content-security-policy']).toBe(SITE_CSP)
      expect(response.headers['cache-control']).toBe('no-store')
    }
  })

  it('caches hashed assets for a year and never caches the theme script', async () => {
    const instance = await site()
    expect((await instance.inject('/assets/a.1234.js')).headers['cache-control']).toBe('public, max-age=31536000, immutable')
    expect((await instance.inject('/theme-init.js')).headers['cache-control']).toBe('no-store')
  })

  it('404s a missing asset and never answers an API path with HTML', async () => {
    const instance = await site()
    const asset = await instance.inject('/assets/missing.js')
    expect(asset.statusCode).toBe(404)
    expect(asset.json().error.code).toBe('ROUTE_NOT_FOUND')
    const api = await instance.inject('/api/v1/nothing')
    expect(api.statusCode).toBe(404)
    expect(api.headers['content-type']).toContain('application/json')
  })

  it('keeps the document out of reach of non-GET requests', async () => {
    const instance = await site()
    const posted = await instance.inject({ method: 'POST', url: '/store', payload: {} })
    expect(posted.statusCode).toBe(404)
    expect(posted.body).not.toContain('site')
  })
})
