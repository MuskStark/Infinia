import { describe, expect, it } from 'vitest'

import type { FastifyInstance } from 'fastify'

import { registerWorkspaceRoutes } from './workspace.js'
import { buildTestApp, call, makeDeps } from './session-test-support.js'
import type { TestDeps } from './session-test-support.js'

/** S-15 examples for the workspace domain: E18/E19, R16/R17/R18. */
function appWithDeps(): TestDeps & { app: FastifyInstance } {
  const test = makeDeps()
  const app = buildTestApp((instance) => {
    registerWorkspaceRoutes(instance, test.deps)
  })
  return { ...test, app }
}

async function boundApp(): Promise<TestDeps & { app: FastifyInstance }> {
  const test = appWithDeps()
  await test.deps.workspace.bind('/tmp/ws')
  return test
}

describe('GET/PUT /api/v1/workspace (S-15 E18, R17)', () => {
  it('reports an unbound workspace as null fields', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'GET', '/api/v1/workspace')
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ rootPath: null, name: null })
  })

  it('binds a root and reports it', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'PUT', '/api/v1/workspace', { rootPath: '/tmp/ws' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ rootPath: '/tmp/ws', name: 'ws' })
    const after = await call(test.app, 'GET', '/api/v1/workspace')
    expect(after.json()).toEqual({ rootPath: '/tmp/ws', name: 'ws' })
  })

  it('rejects rebinding to a missing directory and keeps the old binding (E18/R17)', async () => {
    const test = await boundApp()
    const res = await call(test.app, 'PUT', '/api/v1/workspace', { rootPath: '/no/such/dir' })
    expect(res.statusCode).toBe(422)
    expect(res.json().error.code).toBe('UNPROCESSABLE_WORKSPACE_ROOT')
    const after = await call(test.app, 'GET', '/api/v1/workspace')
    expect(after.json()).toEqual({ rootPath: '/tmp/ws', name: 'ws' })
  })

  it('rejects a relative rootPath with 400 INVALID_BODY (R17: 格式非法)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'PUT', '/api/v1/workspace', { rootPath: 'tmp/ws' })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_BODY')
    expect(res.json().error.details).toEqual({ path: 'rootPath' })
  })

  it('rejects unknown body fields with 400 INVALID_BODY (R6)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'PUT', '/api/v1/workspace', { rootPath: '/tmp/ws', extra: 1 })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_BODY')
    expect(res.json().error.details).toEqual({ path: 'extra' })
  })
})

describe('workspace path rules (S-15 E19, R16)', () => {
  it('answers 403 FORBIDDEN_PATH for a traversal path (E19)', async () => {
    const test = await boundApp()
    const res = await call(test.app, 'GET', '/api/v1/workspace/file?path=../../hosts')
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe('FORBIDDEN_PATH')
  })

  it('answers 403 FORBIDDEN_PATH for an absolute path (R16)', async () => {
    const test = await boundApp()
    const res = await call(test.app, 'GET', '/api/v1/workspace/file?path=/etc/hosts')
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe('FORBIDDEN_PATH')
  })

  it('answers 403 FORBIDDEN_PATH for a traversal path on the tree route too (R16)', async () => {
    const test = await boundApp()
    const res = await call(test.app, 'GET', '/api/v1/workspace/tree?path=docs/../..')
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe('FORBIDDEN_PATH')
  })

  it('answers 400 INVALID_QUERY for an empty path parameter (R16)', async () => {
    const test = await boundApp()
    const res = await call(test.app, 'GET', '/api/v1/workspace/file?path=')
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_QUERY')
  })
})

describe('GET /api/v1/workspace/tree (R16, R5 pagination)', () => {
  it('lists the root by default and forwards the path filter', async () => {
    const test = await boundApp()
    const res = await call(test.app, 'GET', '/api/v1/workspace/tree?path=docs')
    expect(res.statusCode).toBe(200)
    const body = res.json() as { items: { path: string }[]; nextCursor: string | null }
    expect(body.items).toHaveLength(3)
    expect(test.workspace.treeQueries[0]?.path).toBe('docs')
  })

  it('forwards clamped cursor/limit to the service (R5)', async () => {
    const test = await boundApp()
    const first = await call(test.app, 'GET', '/api/v1/workspace/tree?limit=1')
    expect(first.statusCode).toBe(200)
    expect((first.json() as { items: unknown[] }).items).toHaveLength(1)
    expect((first.json() as { nextCursor: string | null }).nextCursor).toBe('docs')
    expect(test.workspace.treeQueries[0]?.limit).toBe(1)
    const cursor = (first.json() as { nextCursor: string }).nextCursor
    const second = await call(test.app, 'GET', `/api/v1/workspace/tree?limit=1&cursor=${String(cursor)}`)
    expect((second.json() as { items: { path: string }[] }).items.map((node) => node.path)).toEqual(['notes'])
  })

  it('answers 422 UNPROCESSABLE_WORKSPACE_UNBOUND when unbound (R17)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'GET', '/api/v1/workspace/tree')
    expect(res.statusCode).toBe(422)
    expect(res.json().error.code).toBe('UNPROCESSABLE_WORKSPACE_UNBOUND')
  })
})

describe('GET /api/v1/workspace/file (R16)', () => {
  it('returns a text file preview', async () => {
    const test = await boundApp()
    const res = await call(test.app, 'GET', '/api/v1/workspace/file?path=a.txt')
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      path: 'a.txt',
      kind: 'text',
      content: 'hello',
      mediaType: 'text/plain',
      sizeBytes: 5,
      truncated: false,
    })
  })

  it('returns image kind with base64 payload', async () => {
    const test = await boundApp()
    const res = await call(test.app, 'GET', '/api/v1/workspace/file?path=pic.png')
    expect(res.statusCode).toBe(200)
    const body = res.json() as { kind: string; contentBase64?: string }
    expect(body.kind).toBe('image')
    expect(body.contentBase64).toBe('aGk=')
  })

  it('answers 400 INVALID_QUERY when the path parameter is missing (R16)', async () => {
    const test = await boundApp()
    const res = await call(test.app, 'GET', '/api/v1/workspace/file')
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_QUERY')
    expect(res.json().error.details).toEqual({ path: 'path' })
  })

  it('answers 404 FILE_NOT_FOUND for a missing file (R16)', async () => {
    const test = await boundApp()
    const res = await call(test.app, 'GET', '/api/v1/workspace/file?path=missing.txt')
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('FILE_NOT_FOUND')
  })

  it('answers 422 UNPROCESSABLE_WORKSPACE_UNBOUND when unbound (R17)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'GET', '/api/v1/workspace/file?path=a.txt')
    expect(res.statusCode).toBe(422)
    expect(res.json().error.code).toBe('UNPROCESSABLE_WORKSPACE_UNBOUND')
  })
})

describe('GET /api/v1/workspace/changes and …/diff (R16/R18)', () => {
  it('lists the accumulated changes with pagination', async () => {
    const test = await boundApp()
    const res = await call(test.app, 'GET', '/api/v1/workspace/changes')
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      items: [
        { path: 'a.txt', status: 'modified', additions: 2, deletions: 1 },
        { path: 'b.txt', status: 'added', additions: 10, deletions: 0 },
      ],
      nextCursor: null,
    })
    const paged = await call(test.app, 'GET', '/api/v1/workspace/changes?limit=1')
    expect((paged.json() as { nextCursor: string | null }).nextCursor).toBe('a.txt')
  })

  it('answers 422 UNPROCESSABLE_WORKSPACE_UNBOUND when unbound (R17)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'GET', '/api/v1/workspace/changes')
    expect(res.statusCode).toBe(422)
    expect(res.json().error.code).toBe('UNPROCESSABLE_WORKSPACE_UNBOUND')
  })

  it('returns the unified diff for a path', async () => {
    const test = await boundApp()
    const res = await call(test.app, 'GET', '/api/v1/workspace/diff?path=a.txt')
    expect(res.statusCode).toBe(200)
    const body = res.json() as { path: string; diff: string; truncated: boolean }
    expect(body.path).toBe('a.txt')
    expect(body.diff).toContain('--- a/a.txt')
    expect(body.truncated).toBe(false)
  })

  it('answers 404 FILE_NOT_FOUND for a diff of a missing file (R16)', async () => {
    const test = await boundApp()
    const res = await call(test.app, 'GET', '/api/v1/workspace/diff?path=missing.txt')
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('FILE_NOT_FOUND')
  })
})

describe('POST /api/v1/workspace/revert (S-15 R18)', () => {
  it('reverts everything when path is omitted (R18)', async () => {
    const test = await boundApp()
    const res = await call(test.app, 'POST', '/api/v1/workspace/revert', {})
    expect(res.statusCode).toBe(204)
    expect(test.workspace.revertedPaths).toEqual([null])
  })

  it('reverts a single path (R18)', async () => {
    const test = await boundApp()
    const res = await call(test.app, 'POST', '/api/v1/workspace/revert', { path: 'a.txt' })
    expect(res.statusCode).toBe(204)
    expect(test.workspace.revertedPaths).toEqual(['a.txt'])
  })

  it('answers 404 FILE_NOT_FOUND for a missing path (R18)', async () => {
    const test = await boundApp()
    const res = await call(test.app, 'POST', '/api/v1/workspace/revert', { path: 'missing.txt' })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('FILE_NOT_FOUND')
  })

  it('answers 403 FORBIDDEN_PATH for an escaping revert path (R16)', async () => {
    const test = await boundApp()
    const res = await call(test.app, 'POST', '/api/v1/workspace/revert', { path: '../outside.txt' })
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe('FORBIDDEN_PATH')
  })

  it('rejects a malformed body with 400 INVALID_BODY (R6)', async () => {
    const test = await boundApp()
    const res = await call(test.app, 'POST', '/api/v1/workspace/revert', { path: 5 })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_BODY')
    expect(res.json().error.details).toEqual({ path: 'path' })
  })

  it('answers 422 UNPROCESSABLE_WORKSPACE_UNBOUND when unbound (R17)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/workspace/revert', {})
    expect(res.statusCode).toBe(422)
    expect(res.json().error.code).toBe('UNPROCESSABLE_WORKSPACE_UNBOUND')
  })
})
