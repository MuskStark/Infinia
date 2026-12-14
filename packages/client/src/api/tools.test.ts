import { describe, expect, it } from 'vitest'

import { createApi } from './index.js'
import { apiContext, envelopeError, jsonResponse } from './test-support.js'

// Tool catalog route (specs/http 工具〔2026-12-15 补 · 卡 W6〕): the workflow
// editor's tool dropdown source.

const ENTRY = {
  name: 'read-file',
  description: 'Read a text file from the workspace.',
  inputSchema: {
    type: 'object',
    properties: { path: { type: 'string' } },
    required: ['path'],
    additionalProperties: false,
  },
}

function withApi(handler: Parameters<typeof apiContext>[0]) {
  const { ctx, requests } = apiContext(handler)
  return {
    requests,
    api: createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token }),
  }
}

describe('tools api', () => {
  it('GET /tools/catalog returns the validated catalog entries', async () => {
    const { api, requests } = withApi(() => jsonResponse(200, { items: [ENTRY], nextCursor: null }))
    const catalog = await api.tools.catalog()
    expect(catalog.nextCursor).toBeNull()
    expect(catalog.items[0]?.name).toBe('read-file')
    expect(catalog.items[0]?.inputSchema).toEqual(ENTRY.inputSchema)
    expect(requests[0]!.method).toBe('GET')
    expect(requests[0]!.url.pathname).toBe('/api/v1/tools/catalog')
  })

  it('accepts an empty catalog', async () => {
    const { api } = withApi(() => jsonResponse(200, { items: [], nextCursor: null }))
    await expect(api.tools.catalog()).resolves.toEqual({ items: [], nextCursor: null })
  })

  it('surfaces error envelopes as ApiError', async () => {
    const { api } = withApi(() => envelopeError(401, 'UNAUTHORIZED', 'missing bearer token'))
    await expect(api.tools.catalog()).rejects.toMatchObject({ status: 401, code: 'UNAUTHORIZED' })
  })
})
