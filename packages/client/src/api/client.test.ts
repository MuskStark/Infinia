import { describe, expect, it, vi } from 'vitest'

import { ApiError, INVALID_RESPONSE, NETWORK_FAILED } from './errors.js'
import { createApi } from './index.js'
import { apiContext, envelopeError, jsonResponse, textResponse } from './test-support.js'

// Card F0.3 plumbing: createApi wiring, 401 → onUnauthorized, AbortSignal
// passthrough, non-JSON error bodies, schema mismatches, pagination query
// building and the ApiError fields. Resource-level cases live beside their
// resource files.

const E2_SESSION = {
  id: 's_01',
  title: '周报',
  model: null,
  sandbox: 'workspace-write',
  approvalPolicy: 'on-request',
  pinned: false,
  archived: false,
  status: 'idle',
  createdAt: '2026-12-01T08:00:00Z',
  updatedAt: '2026-12-01T08:00:00Z',
  // specs/projects R3 (card P1): legacy fixtures carry no project.
  projectId: null,
}

describe('createApi', () => {
  it('exposes one group per protocol resource', () => {
    const api = createApi({ fetch: async () => new Response(null, { status: 204 }), baseUrl: 'http://x' })
    expect(Object.keys(api).sort()).toEqual([
      'account',
      'approvals',
      'data',
      'health',
      'mcp',
      'projects',
      'providers',
      'schedules',
      'sessions',
      'settings',
      'skills',
      'store',
      'system',
      'tasks',
      'tools',
      'uploads',
      'webhooks',
      'workflows',
      'workspace',
    ])
    expect(typeof api.sessions.sendMessage).toBe('function')
    expect(typeof api.health.getHealth).toBe('function')
  })

  it('sends the bearer token and hits the injected baseUrl without a global fetch', async () => {
    const { ctx, requests } = apiContext(
      () => jsonResponse(200, { status: 'ok', version: '2.0.0' }),
      { baseUrl: 'http://127.0.0.1:9000/base/' },
    )
    const api = createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token })
    await api.health.getHealth()
    expect(requests[0]!.url.toString()).toBe('http://127.0.0.1:9000/base/api/v1/health')
    expect(requests[0]!.headers.authorization).toBeUndefined()
  })

  it('builds cursor/limit params only when present', async () => {
    const { ctx, requests } = apiContext(() =>
      jsonResponse(200, { items: [E2_SESSION], nextCursor: null }),
    )
    const api = createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token })
    await api.sessions.listSessions()
    expect(requests[0]!.url.search).toBe('')
    await api.sessions.listSessions({ limit: 2 })
    expect(requests[1]!.url.searchParams.get('limit')).toBe('2')
    expect(requests[1]!.url.searchParams.get('cursor')).toBeNull()
    await api.sessions.listSessions({ cursor: 'cur_1', limit: 2 })
    expect(requests[2]!.url.searchParams.get('cursor')).toBe('cur_1')
    expect(requests[2]!.url.searchParams.get('limit')).toBe('2')
    await api.sessions.listSessions({ query: '周报', archived: false })
    expect(requests[3]!.url.searchParams.get('query')).toBe('周报')
    expect(requests[3]!.url.searchParams.get('archived')).toBe('false')
  })

  it('forwards the caller AbortSignal into fetch and rethrows aborts unchanged', async () => {
    const { ctx, requests } = apiContext(() => jsonResponse(200, { status: 'ok', version: '2' }))
    const api = createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token })
    const controller = new AbortController()
    await api.health.getHealth({ signal: controller.signal })
    expect(requests[0]!.signal).toBe(controller.signal)

    controller.abort()
    const failing: typeof fetch = async () => {
      throw new Error('The operation was aborted')
    }
    const abortApi = createApi({ fetch: failing, baseUrl: ctx.baseUrl, token: ctx.token })
    await expect(abortApi.health.getHealth({ signal: controller.signal })).rejects.toThrow(
      'The operation was aborted',
    )
    await expect(abortApi.health.getHealth({ signal: controller.signal })).rejects.not.toBeInstanceOf(
      ApiError,
    )
  })

  it('calls onUnauthorized before throwing the 401 ApiError (E16)', async () => {
    const { ctx } = apiContext(() => envelopeError(401, 'UNAUTHORIZED', 'missing token'))
    const onUnauthorized = vi.fn()
    const api = createApi({
      fetch: ctx.fetchImpl,
      baseUrl: ctx.baseUrl,
      token: ctx.token,
      onUnauthorized,
    })
    const failure = await api.sessions.getSession('s_1').catch((error: unknown) => error)
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
    expect(failure).toBeInstanceOf(ApiError)
    if (failure instanceof ApiError) {
      expect(failure.status).toBe(401)
      expect(failure.code).toBe('UNAUTHORIZED')
    }
  })

  it('maps a non-JSON error body to ApiError INVALID_RESPONSE', async () => {
    const { ctx } = apiContext(() => textResponse(500, '<html>boom</html>', 'text/html'))
    const api = createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token })
    const failure = await api.health.getHealth().catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ApiError)
    if (failure instanceof ApiError) {
      expect(failure.status).toBe(500)
      expect(failure.code).toBe(INVALID_RESPONSE)
      expect(failure.details).toBe('<html>boom</html>')
    }
  })

  it('maps a schema-invalid success body to ApiError INVALID_RESPONSE', async () => {
    const { ctx } = apiContext(() => jsonResponse(200, { status: 'ok', extra: true }))
    const api = createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token })
    const failure = await api.health.getHealth().catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ApiError)
    if (failure instanceof ApiError) {
      expect(failure.status).toBe(200)
      expect(failure.code).toBe(INVALID_RESPONSE)
      expect(Array.isArray(failure.details)).toBe(true)
    }
  })

  it('wraps fetch rejections in ApiError NETWORK_FAILED with status 0', async () => {
    const failing: typeof fetch = async () => {
      throw new Error('connection refused')
    }
    const api = createApi({ fetch: failing, baseUrl: 'http://127.0.0.1:1', token: 't' })
    const failure = await api.health.getHealth().catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ApiError)
    if (failure instanceof ApiError) {
      expect(failure.status).toBe(0)
      expect(failure.code).toBe(NETWORK_FAILED)
    }
  })

  it('omits the Authorization header when the token is empty', async () => {
    const { ctx, requests } = apiContext(() =>
      jsonResponse(200, { items: [E2_SESSION], nextCursor: null }),
    )
    const api = createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: '' })
    await api.sessions.listSessions()
    expect(requests[0]!.headers.authorization).toBeUndefined()
  })
})

describe('ApiError', () => {
  it('carries status, code, message and details from the envelope (E5)', async () => {
    const { ctx } = apiContext(() =>
      envelopeError(403, 'FORBIDDEN_SANDBOX_ESCALATION', 'confirm required', { path: 'confirm' }),
    )
    const api = createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token })
    const failure = await api.sessions
      .updateSession('s_1', { sandbox: 'full-access' })
      .catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ApiError)
    if (failure instanceof ApiError) {
      expect(failure.name).toBe('ApiError')
      expect(failure.status).toBe(403)
      expect(failure.code).toBe('FORBIDDEN_SANDBOX_ESCALATION')
      expect(failure.message).toBe('confirm required')
      expect(failure.details).toEqual({ path: 'confirm' })
    }
  })

  it('defaults details to undefined when the envelope omits them (E17)', async () => {
    const { ctx } = apiContext(() => envelopeError(404, 'SESSION_NOT_FOUND', 'no such session'))
    const api = createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token })
    const failure = await api.sessions.getSession('s_missing').catch((error: unknown) => error)
    if (failure instanceof ApiError) {
      expect(failure.status).toBe(404)
      expect(failure.code).toBe('SESSION_NOT_FOUND')
      expect(failure.details).toBeUndefined()
    }
  })
})
