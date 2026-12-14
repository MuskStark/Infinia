import Fastify from 'fastify'

import { describe, expect, it } from 'vitest'

import { addBearerAuth } from '../auth.js'
import { registerToolCatalogRoute } from './tools.js'
import type { ToolCatalogRouteDeps } from './tools.js'

// specs/http 路由表「工具」〔2026-12-15 补 · 卡 W6〕: GET /api/v1/tools/catalog
// — the ui-workflow R18 tool dropdown source, behind the bearer token like the
// other /api/v1/tools routes (S-15 R1).

const TOKEN = 't0k3n'

const ENTRIES = [
  {
    name: 'read-file',
    description: 'Read a text file from the workspace.',
    inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
  },
]

function depsOver(entries: typeof ENTRIES): ToolCatalogRouteDeps {
  return { catalog: () => entries }
}

async function buildApp(deps: ToolCatalogRouteDeps) {
  const app = Fastify()
  addBearerAuth(app, TOKEN)
  registerToolCatalogRoute(app, deps)
  await app.ready()
  return app
}

describe('GET /api/v1/tools/catalog', () => {
  it('requires the session bearer token (S-15 R1, like the other tool routes)', async () => {
    const app = await buildApp(depsOver(ENTRIES))
    const anonymous = await app.inject({ method: 'GET', url: '/api/v1/tools/catalog' })
    expect(anonymous.statusCode).toBe(401)
    const authorized = await app.inject({
      method: 'GET',
      url: '/api/v1/tools/catalog',
      headers: { authorization: `Bearer ${TOKEN}` },
    })
    expect(authorized.statusCode).toBe(200)
  })

  it('answers the list envelope with the injected catalog entries', async () => {
    const app = await buildApp(depsOver(ENTRIES))
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/tools/catalog',
      headers: { authorization: `Bearer ${TOKEN}` },
    })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ items: ENTRIES, nextCursor: null })
  })

  it('reads the catalog per request (live registry snapshot)', async () => {
    let entries: typeof ENTRIES = []
    const app = await buildApp({ catalog: () => entries })
    const headers = { authorization: `Bearer ${TOKEN}` }
    const before = await app.inject({ method: 'GET', url: '/api/v1/tools/catalog', headers })
    expect(before.json()).toEqual({ items: [], nextCursor: null })
    entries = ENTRIES
    const after = await app.inject({ method: 'GET', url: '/api/v1/tools/catalog', headers })
    expect(after.json()).toEqual({ items: ENTRIES, nextCursor: null })
  })
})
