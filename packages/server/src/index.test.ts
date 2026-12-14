import { describe, expect, it } from 'vitest'

import { ApiError, createApp } from './index.js'
import { setInternalErrorSink } from './errors.js'
import type { InternalErrorReport } from './errors.js'

/** Builds a Fastify instance for the route/auth/error examples of S-15. */
async function buildApp(token: string) {
  return createApp({ token, replay: async () => [], subscribe: () => () => {} })
}

// E1: GET /api/v1/health without Authorization answers 200 {status, version}.
describe('GET /api/v1/health (S-15 E1)', () => {
  it('answers 200 {status:"ok", version} without a token', async () => {
    const app = await buildApp('t0k3n')
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ status: 'ok', version: '0.0.0' })
  })

  it('reports the injected version string', async () => {
    const app = createApp({
      token: 't0k3n',
      version: '9.9.9',
      replay: async () => [],
      subscribe: () => () => {},
    })
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' })
    expect(res.json()).toEqual({ status: 'ok', version: '9.9.9' })
  })
})

// E16: any protected route without a token answers 401 UNAUTHORIZED in the
// error envelope; a mismatched token is the same failure (S-15 R1).
describe('bearer auth (S-15 R1 / E16)', () => {
  it('answers 401 UNAUTHORIZED envelope when the header is missing', async () => {
    const app = await buildApp('t0k3n')
    const res = await app.inject({ method: 'GET', url: '/api/v1/sessions' })
    expect(res.statusCode).toBe(401)
    expect(res.json()).toEqual({
      error: { code: 'UNAUTHORIZED', message: expect.any(String) },
    })
  })

  it('answers 401 UNAUTHORIZED envelope when the token does not match', async () => {
    const app = await buildApp('t0k3n')
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/sessions',
      headers: { authorization: 'Bearer wrong' },
    })
    expect(res.statusCode).toBe(401)
    expect(res.json().error.code).toBe('UNAUTHORIZED')
  })

  it('answers 401 for malformed Authorization schemes', async () => {
    const app = await buildApp('t0k3n')
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/sessions',
      headers: { authorization: `Basic ${Buffer.from('u:p').toString('base64')}` },
    })
    expect(res.statusCode).toBe(401)
    expect(res.json().error.code).toBe('UNAUTHORIZED')
  })

  it('lets an authenticated request reach routing (unknown route → 404)', async () => {
    const app = await buildApp('t0k3n')
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/definitely-not-a-route',
      headers: { authorization: 'Bearer t0k3n' },
    })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('ROUTE_NOT_FOUND')
  })
})

// R4: failures use the error envelope; code → status comes from errors.ts and
// codes outside the table collapse to 500.
describe('error envelope (S-15 R4)', () => {
  it('maps a coded domain error to its HTTP status with details', async () => {
    const app = await buildApp('t0k3n')
    app.post('/api/v1/test-boom', async () => {
      throw new ApiError({
        code: 'INVALID_DECISION',
        message: 'decision must be one of allow-once, allow-always, deny',
        details: { path: 'decision' },
      })
    })
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/test-boom',
      headers: { authorization: 'Bearer t0k3n' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({
      error: {
        code: 'INVALID_DECISION',
        message: 'decision must be one of allow-once, allow-always, deny',
        details: { path: 'decision' },
      },
    })
  })

  it('sends codes outside the mapping table as 500', async () => {
    const app = await buildApp('t0k3n')
    app.get('/api/v1/test-weird', async () => {
      throw new ApiError({ code: 'TOTALLY_UNKNOWN', message: 'mystery' })
    })
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/test-weird',
      headers: { authorization: 'Bearer t0k3n' },
    })
    expect(res.statusCode).toBe(500)
    expect(res.json().error.code).toBe('TOTALLY_UNKNOWN')
  })

  it('wraps uncoded thrown errors into a 500 INTERNAL envelope', async () => {
    const app = await buildApp('t0k3n')
    app.get('/api/v1/test-broken', async () => {
      throw new Error('something exploded')
    })
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/test-broken',
      headers: { authorization: 'Bearer t0k3n' },
    })
    expect(res.statusCode).toBe(500)
    const body = res.json()
    expect(body.error.code).toBe('INTERNAL')
    // 〔2026-12-13 补 · 代码审查〕: the raw message never reaches the client.
    expect(body.error.message).toBe('Internal server error')
  })

  it('reports the raw internal error to the internal error sink only', async () => {
    const reports: InternalErrorReport[] = []
    setInternalErrorSink((report) => reports.push(report))
    try {
      const app = await buildApp('t0k3n')
      app.get('/api/v1/test-leak', async () => {
        throw new Error('SQLITE_BUSY: database /srv/secrets/accounts.db is locked')
      })
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/test-leak',
        headers: { authorization: 'Bearer t0k3n' },
      })
      expect(res.statusCode).toBe(500)
      expect(res.payload).not.toContain('SQLITE_BUSY')
      expect(res.json().error.message).toBe('Internal server error')
    } finally {
      setInternalErrorSink(null)
    }
    expect(reports).toHaveLength(1)
    expect(reports[0]?.error).toBeInstanceOf(Error)
    expect((reports[0]?.error as Error).message).toContain('SQLITE_BUSY')
    expect(reports[0]?.method).toBe('GET')
    expect(reports[0]?.url).toBe('/api/v1/test-leak')
  })

  it('does not report client failures (4xx) to the internal error sink', async () => {
    const reports: InternalErrorReport[] = []
    setInternalErrorSink((report) => reports.push(report))
    try {
      const app = await buildApp('t0k3n')
      app.get('/api/v1/test-404', async () => {
        throw new ApiError({ code: 'SESSION_NOT_FOUND', message: 'session s_1 does not exist' })
      })
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/test-404',
        headers: { authorization: 'Bearer t0k3n' },
      })
      expect(res.statusCode).toBe(404)
      expect(res.json().error.message).toBe('session s_1 does not exist')
    } finally {
      setInternalErrorSink(null)
    }
    expect(reports).toHaveLength(0)
  })

  it('maps coded domain errors carried on plain Error subclasses', async () => {
    const app = await buildApp('t0k3n')
    class Coded extends Error {
      readonly code = 'SESSION_NOT_FOUND'
    }
    app.get('/api/v1/test-missing', async () => {
      throw new Coded('session s_missing does not exist')
    })
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/test-missing',
      headers: { authorization: 'Bearer t0k3n' },
    })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('SESSION_NOT_FOUND')
  })
})
