import { afterEach, describe, expect, it } from 'vitest'

import { createApp } from './index.js'

// Plan §3.1 / S-15 global conventions: by default only loopback origins and
// `app://shell` are allowed; INFINIA_CORS_EXTRA_ORIGINS entries arrive through
// the `extraOrigins` construction argument and are appended verbatim.
async function buildApp(extraOrigins?: readonly string[]) {
  return createApp({
    token: 't0k3n',
    replay: async () => [],
    subscribe: () => () => {},
    ...(extraOrigins === undefined ? {} : { extraOrigins }),
  })
}

afterEach(() => {
  /* keep scopes isolated; nothing global to reset */
})

describe('CORS origin allow-list', () => {
  it.each([
    ['http://localhost:5173'],
    ['http://localhost'],
    ['http://127.0.0.1:24058'],
    ['http://[::1]:3000'],
    ['app://shell'],
  ])('reflects allowed origin %s', async (origin) => {
    const app = await buildApp()
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { origin },
    })
    expect(res.statusCode).toBe(200)
    expect(res.headers['access-control-allow-origin']).toBe(origin)
  })

  it('rejects a non-loopback origin by withholding the CORS header', async () => {
    const app = await buildApp()
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { origin: 'https://evil.example' },
    })
    expect(res.statusCode).toBe(200)
    expect(res.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('rejects origins that only look loopback-ish', async () => {
    const app = await buildApp()
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { origin: 'https://localhost.evil.example' },
    })
    expect(res.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('does not send a CORS header when the request has no Origin', async () => {
    const app = await buildApp()
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' })
    expect(res.statusCode).toBe(200)
    expect(res.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('allows exactly the origins appended via extraOrigins', async () => {
    const app = await buildApp(['https://allowed.example'])
    const yes = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { origin: 'https://allowed.example' },
    })
    expect(yes.headers['access-control-allow-origin']).toBe('https://allowed.example')

    const sibling = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { origin: 'https://allowed.example.evil.test' },
    })
    expect(sibling.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('answers preflight requests for allowed origins with the API methods', async () => {
    const app = await buildApp()
    const res = await app.inject({
      method: 'OPTIONS',
      url: '/api/v1/sessions',
      headers: {
        origin: 'http://localhost:5173',
        'access-control-request-method': 'PATCH',
      },
    })
    expect(res.statusCode).toBe(204)
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173')
    const methods = String(res.headers['access-control-allow-methods'])
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(methods).toContain(method)
    }
  })
})
