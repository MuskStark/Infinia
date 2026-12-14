import { describe, expect, it } from 'vitest'

import { createApi } from './index.js'
import { apiContext, envelopeError, jsonResponse } from './test-support.js'

// Project routes (specs/projects 路由表, card P3 client half): list, create
// (E1/E2/E3), get, rename (E8) and delete (E9). The plumbing-level cases
// (401, abort, non-JSON bodies) live in client.test.ts.

const P1_PROJECT = {
  id: 'p_a',
  name: 'proj-a',
  directory: '/tmp/proj-a',
  createdAt: '2026-12-09T08:00:00Z',
  updatedAt: '2026-12-09T08:00:00Z',
}

function withApi(
  handler: Parameters<typeof apiContext>[0],
): ReturnType<typeof apiContext> & { api: ReturnType<typeof createApi> } {
  const { ctx, requests } = apiContext(handler)
  return {
    ctx,
    requests,
    api: createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token }),
  }
}

describe('projects api', () => {
  it('lists projects as {items} (the R5 order comes from the server)', async () => {
    const { api, requests } = withApi(() => jsonResponse(200, { items: [P1_PROJECT] }))
    const list = await api.projects.listProjects()
    expect(list.items).toEqual([P1_PROJECT])
    expect(requests[0]!.method).toBe('GET')
    expect(requests[0]!.url.pathname).toBe('/api/v1/projects')
  })

  it('creates a project (E1) and omits the name field when only a directory is sent', async () => {
    const { api, requests } = withApi(() => jsonResponse(201, P1_PROJECT))
    const named = await api.projects.createProject({ directory: '/tmp/proj-a', name: '项目 A' })
    expect(named.id).toBe('p_a')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({ directory: '/tmp/proj-a', name: '项目 A' })
    const bare = await api.projects.createProject({ directory: '/tmp/proj-a' })
    expect(bare.directory).toBe('/tmp/proj-a')
    expect(JSON.parse(requests[1]!.bodyText!)).toEqual({ directory: '/tmp/proj-a' })
    expect(requests[1]!.method).toBe('POST')
    expect(requests[0]!.url.pathname).toBe('/api/v1/projects')
  })

  it('surfaces PROJECT_DIRECTORY_INVALID (E2) and PROJECT_DIRECTORY_DUPLICATE (E3) as ApiError', async () => {
    const { api } = withApi((request) => {
      const body = JSON.parse(request.bodyText ?? '{}') as { directory?: string }
      return body.directory === '/tmp/missing'
        ? envelopeError(422, 'PROJECT_DIRECTORY_INVALID', 'directory does not exist')
        : envelopeError(409, 'PROJECT_DIRECTORY_DUPLICATE', "project 'p_a' already uses this directory")
    })
    await expect(api.projects.createProject({ directory: '/tmp/missing' })).rejects.toMatchObject({
      status: 422,
      code: 'PROJECT_DIRECTORY_INVALID',
    })
    await expect(api.projects.createProject({ directory: '/tmp/proj-a' })).rejects.toMatchObject({
      status: 409,
      code: 'PROJECT_DIRECTORY_DUPLICATE',
    })
  })

  it('gets one project and reports PROJECT_NOT_FOUND for unknown ids', async () => {
    const { api, requests } = withApi((request) =>
      request.url.pathname.endsWith('/projects/p_missing')
        ? envelopeError(404, 'PROJECT_NOT_FOUND', 'no such project')
        : jsonResponse(200, P1_PROJECT),
    )
    const project = await api.projects.getProject('p_a')
    expect(project.name).toBe('proj-a')
    expect(requests[0]!.url.pathname).toBe('/api/v1/projects/p_a')
    await expect(api.projects.getProject('p_missing')).rejects.toMatchObject({
      status: 404,
      code: 'PROJECT_NOT_FOUND',
    })
  })

  it('renames with PATCH {name} (E8)', async () => {
    const { api, requests } = withApi(() => jsonResponse(200, { ...P1_PROJECT, name: '重命名' }))
    const renamed = await api.projects.renameProject('p_a', '重命名')
    expect(renamed.name).toBe('重命名')
    expect(requests[0]!.method).toBe('PATCH')
    expect(requests[0]!.url.pathname).toBe('/api/v1/projects/p_a')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({ name: '重命名' })
  })

  it('removes with DELETE and rides the deleteSessions cascade flag (E9)', async () => {
    const { api, requests } = withApi(() => new Response(null, { status: 204 }))
    await expect(api.projects.removeProject('p_a')).resolves.toBeUndefined()
    await expect(api.projects.removeProject('p_a', { deleteSessions: true })).resolves.toBeUndefined()
    expect(requests[0]!.method).toBe('DELETE')
    expect(requests[0]!.url.pathname).toBe('/api/v1/projects/p_a')
    expect(requests[0]!.url.search).toBe('')
    expect(requests[1]!.url.searchParams.get('deleteSessions')).toBe('true')
  })

  it('surfaces PROJECT_NOT_EMPTY as 409 ApiError (E9)', async () => {
    const { api } = withApi(() => envelopeError(409, 'PROJECT_NOT_EMPTY', 'project still has sessions'))
    await expect(api.projects.removeProject('p_a')).rejects.toMatchObject({
      status: 409,
      code: 'PROJECT_NOT_EMPTY',
    })
  })
})
