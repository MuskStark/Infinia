import { describe, expect, it } from 'vitest'

import { createApi } from './index.js'
import { apiContext, envelopeError, jsonResponse } from './test-support.js'

// Workspace routes: E18 bad root, E19 path escape, plus the field-table shapes
// for tree nodes, file previews, changes and diffs.

const WORKSPACE = { rootPath: '/tmp/ws', name: 'ws' }
const TREE_NODE = { name: 'src', path: 'src', kind: 'dir', childCount: 2 }
const FILE = {
  path: 'README.md',
  kind: 'text',
  content: '# hi',
  mediaType: 'text/markdown',
  sizeBytes: 5,
  truncated: false,
}
const CHANGE = { path: 'src/a.ts', status: 'modified', additions: 3, deletions: 1 }
const DIFF = { path: 'src/a.ts', diff: '--- a\n+++ b\n', truncated: false }

function withApi(handler: Parameters<typeof apiContext>[0]) {
  const { ctx, requests } = apiContext(handler)
  return {
    requests,
    api: createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token }),
  }
}

describe('workspace api', () => {
  it('reads and rebinds the workspace root', async () => {
    const { api, requests } = withApi((request) =>
      request.method === 'PUT'
        ? envelopeError(422, 'UNPROCESSABLE_WORKSPACE_ROOT', 'not a directory')
        : jsonResponse(200, WORKSPACE),
    )
    const bound = await api.workspace.getWorkspace()
    expect(bound.rootPath).toBe('/tmp/ws')
    await expect(api.workspace.bindWorkspace({ rootPath: '/no/such/dir' })).rejects.toMatchObject({
      status: 422,
      code: 'UNPROCESSABLE_WORKSPACE_ROOT',
    })
    expect(requests[1]!.method).toBe('PUT')
    expect(JSON.parse(requests[1]!.bodyText!)).toEqual({ rootPath: '/no/such/dir' })
  })

  it('resolves the effective binding for one session via ?sessionId= (specs/projects R10, card P3)', async () => {
    const { api, requests } = withApi((request) => {
      if (request.method !== 'GET' || request.url.pathname !== '/api/v1/workspace') {
        return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
      }
      return request.url.searchParams.get('sessionId') === 's_01'
        ? jsonResponse(200, { rootPath: '/tmp/proj-a', name: 'proj-a' })
        : jsonResponse(200, WORKSPACE)
    })
    const effective = await api.workspace.getWorkspace({ sessionId: 's_01' })
    expect(effective.name).toBe('proj-a')
    expect(requests[0]!.url.searchParams.get('sessionId')).toBe('s_01')
    // Omitted parameter keeps the host-level binding (R10).
    const host = await api.workspace.getWorkspace()
    expect(host.name).toBe('ws')
    expect(requests[1]!.url.search).toBe('')
  })

  it('lists the tree with path and pagination query params', async () => {
    const { api, requests } = withApi(() =>
      jsonResponse(200, { items: [TREE_NODE], nextCursor: null }),
    )
    const list = await api.workspace.listTree({ path: 'src', cursor: 'c1', limit: 10 })
    expect(list.items[0]!.kind).toBe('dir')
    expect(requests[0]!.url.pathname).toBe('/api/v1/workspace/tree')
    expect(requests[0]!.url.searchParams.get('path')).toBe('src')
    expect(requests[0]!.url.searchParams.get('cursor')).toBe('c1')
    expect(requests[0]!.url.searchParams.get('limit')).toBe('10')
  })

  it('fetches a file preview and its diff, escaping paths in the query', async () => {
    const { api, requests } = withApi((request) =>
      request.url.pathname.endsWith('/diff')
        ? jsonResponse(200, DIFF)
        : jsonResponse(200, FILE),
    )
    const file = await api.workspace.getFile({ path: 'README.md' })
    expect(file.kind).toBe('text')
    expect(file.truncated).toBe(false)
    const diff = await api.workspace.getDiff({ path: 'src/a.ts' })
    expect(diff.diff).toContain('+++ b')
    expect(requests[0]!.url.searchParams.get('path')).toBe('README.md')
  })

  it('reports FORBIDDEN_PATH for escaped paths (E19)', async () => {
    const { api } = withApi(() => envelopeError(403, 'FORBIDDEN_PATH', 'path escapes root'))
    await expect(api.workspace.getFile({ path: '../../hosts' })).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN_PATH',
    })
  })

  it('lists changes and reverts (R18) with a void 204', async () => {
    const { api, requests } = withApi((request) =>
      request.url.pathname === '/api/v1/workspace/changes'
        ? jsonResponse(200, { items: [CHANGE], nextCursor: null })
        : new Response(null, { status: 204 }),
    )
    const changes = await api.workspace.listChanges({ limit: 50 })
    expect(changes.items[0]!.status).toBe('modified')
    await expect(api.workspace.revertWorkspace({ path: 'src/a.ts' })).resolves.toBeUndefined()
    expect(requests[1]!.method).toBe('POST')
    expect(JSON.parse(requests[1]!.bodyText!)).toEqual({ path: 'src/a.ts' })
  })

  it('reports UNPROCESSABLE_WORKSPACE_UNBOUND while unbound', async () => {
    const { api } = withApi(() =>
      envelopeError(422, 'UNPROCESSABLE_WORKSPACE_UNBOUND', 'no root bound'),
    )
    await expect(api.workspace.listChanges()).rejects.toMatchObject({
      status: 422,
      code: 'UNPROCESSABLE_WORKSPACE_UNBOUND',
    })
  })
})
