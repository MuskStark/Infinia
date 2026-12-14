import { describe, expect, it } from 'vitest'

import { createApi } from './index.js'
import { apiContext, envelopeError, jsonResponse, textResponse } from './test-support.js'

// Startup routes (E1): health without Authorization, setup status, and the
// non-JSON error body fallback (INVALID_RESPONSE).

function withApi(handler: Parameters<typeof apiContext>[0]) {
  const { ctx, requests } = apiContext(handler)
  return {
    requests,
    api: createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token }),
  }
}

describe('health api', () => {
  it('answers E1 without sending Authorization even when a token is set', async () => {
    const { api, requests } = withApi(() => jsonResponse(200, { status: 'ok', version: '2.0.0' }))
    const health = await api.health.getHealth()
    expect(health).toEqual({ status: 'ok', version: '2.0.0' })
    expect(requests[0]!.url.pathname).toBe('/api/v1/health')
    expect(requests[0]!.headers.authorization).toBeUndefined()
  })

  it('reads the setup status with auth', async () => {
    const { api, requests } = withApi(() => jsonResponse(200, { needsSetup: false }))
    const setup = await api.health.getSetupStatus()
    expect(setup.needsSetup).toBe(false)
    expect(requests[0]!.url.pathname).toBe('/api/v1/setup/status')
    expect(requests[0]!.headers.authorization).toBe('Bearer t0k3n')
  })

  it('falls back to INVALID_RESPONSE when an error body is plain text', async () => {
    const { api } = withApi(() => textResponse(503, 'server is starting', 'text/plain'))
    await expect(api.health.getSetupStatus()).rejects.toMatchObject({
      status: 503,
      code: 'INVALID_RESPONSE',
    })
  })

  it('maps the envelope even on non-listed codes', async () => {
    const { api } = withApi(() => envelopeError(500, 'SOMETHING_ELSE', 'table外的码'))
    await expect(api.health.getSetupStatus()).rejects.toMatchObject({
      status: 500,
      code: 'SOMETHING_ELSE',
      message: 'table外的码',
    })
  })
})
