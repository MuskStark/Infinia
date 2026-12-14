import { describe, expect, it } from 'vitest'

import { createApi } from './index.js'
import { apiContext, envelopeError, jsonResponse } from './test-support.js'

// Skill routes: query-filtered listing and the enabled toggle.

const SKILL = {
  id: 'skill_1',
  name: '周报',
  description: '写周报的技能',
  enabled: true,
  source: 'builtin',
  directory: '/skills/authoring-mcp-plugins',
}

function withApi(handler: Parameters<typeof apiContext>[0]) {
  const { ctx, requests } = apiContext(handler)
  return {
    requests,
    api: createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token }),
  }
}

describe('skills api', () => {
  it('lists skills and forwards the query filter', async () => {
    const { api, requests } = withApi(() =>
      jsonResponse(200, { items: [SKILL], nextCursor: null }),
    )
    const list = await api.skills.listSkills({ query: '周报', cursor: 'c1', limit: 30 })
    expect(list.items[0]!.source).toBe('builtin')
    expect(requests[0]!.url.searchParams.get('query')).toBe('周报')
    expect(requests[0]!.url.searchParams.get('cursor')).toBe('c1')
    expect(requests[0]!.url.searchParams.get('limit')).toBe('30')
  })

  it('toggles enabled via PATCH', async () => {
    const { api, requests } = withApi(() => jsonResponse(200, { ...SKILL, enabled: false }))
    const patched = await api.skills.updateSkill('skill_1', { enabled: false })
    expect(patched.enabled).toBe(false)
    expect(requests[0]!.method).toBe('PATCH')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({ enabled: false })
  })

  it('reports SKILL_NOT_FOUND (route table)', async () => {
    const { api } = withApi(() => envelopeError(404, 'SKILL_NOT_FOUND', 'no such skill'))
    await expect(api.skills.updateSkill('skill_x', { enabled: true })).rejects.toMatchObject({
      status: 404,
      code: 'SKILL_NOT_FOUND',
    })
  })

  it('deletes a skill (R39) and reports SKILL_BUILTIN_CONFLICT for builtins', async () => {
    const { api, requests } = withApi((request) =>
      request.url.pathname.endsWith('/skills/skill_1')
        ? new Response(JSON.stringify({ error: { code: 'SKILL_BUILTIN_CONFLICT', message: 'builtin' } }), {
            status: 409,
            headers: { 'content-type': 'application/json' },
          })
        : new Response(null, { status: 204 }),
    )
    await expect(api.skills.deleteSkill('skill_1')).rejects.toMatchObject({
      status: 409,
      code: 'SKILL_BUILTIN_CONFLICT',
    })
    expect(requests[0]!.method).toBe('DELETE')
    expect(requests[0]!.url.pathname).toBe('/api/v1/skills/skill_1')

    const { api: okApi, requests: okRequests } = withApi(() => new Response(null, { status: 204 }))
    await expect(okApi.skills.deleteSkill('deploy-notes')).resolves.toBeUndefined()
    expect(okRequests[0]!.method).toBe('DELETE')
    expect(okRequests[0]!.url.pathname).toBe('/api/v1/skills/deploy-notes')
  })
})
