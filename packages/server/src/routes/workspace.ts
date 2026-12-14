import type { FastifyInstance } from 'fastify'

import { BindWorkspaceBodySchema, RevertBodySchema } from '@infinia/v2-protocol'

import { ApiError } from '../errors.js'
import { invalidBody, optionalString, parsePageQuery, requireString } from './helpers.js'
import type { SessionRoutesDeps } from './helpers.js'

/**
 * Workspace routes (S-15 route table「工作区」): the app-level root binding,
 * the lazy file tree, the file preview, the change list, the per-path diff
 * and the R18 revert. R16 path validation (relative, no `..`, no escape) runs
 * here; deeper escape checks (symlinks) belong to the injected service.
 */

/**
 * specs/projects R10 (card P2): the workspace routes accept the optional
 * `?sessionId=` query parameter and resolve the effective root — the owning
 * project's directory, else the host-level binding — before reading. The
 * revert seam keeps its R35 widening (the session whose log receives the
 * frames); the whole widened seam type is now the base seam.
 */
type WorkspaceRouteDeps = Pick<SessionRoutesDeps, 'workspace'>

export function registerWorkspaceRoutes(app: FastifyInstance, deps: WorkspaceRouteDeps): void {
  // GET /api/v1/workspace — the binding, `{rootPath: null, name: null}` when
  // unbound. specs/projects R10 (card P1): with `?sessionId=` the binding of
  // that session's effective root — the owning project's directory, or the
  // host-level binding for a legacy session (E10). Unknown ids raise
  // SESSION_NOT_FOUND.
  app.get('/api/v1/workspace', async (request) => {
    const query = request.query as Record<string, unknown>
    const sessionId = optionalString(query, 'sessionId')
    return deps.workspace.get(sessionId)
  })

  // PUT /api/v1/workspace — R17: a non-absolute rootPath is a format error
  // (400 INVALID_BODY); a missing directory is 422 and keeps the old binding.
  app.put('/api/v1/workspace', async (request) => {
    const parsed = BindWorkspaceBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    const rootPath = parsed.data.rootPath
    if (!rootPath.startsWith('/')) {
      throw new ApiError({
        code: 'INVALID_BODY',
        message: `rootPath '${rootPath}' is not an absolute path (R17)`,
        details: { path: 'rootPath' },
      })
    }
    return deps.workspace.bind(rootPath)
  })

  // GET /api/v1/workspace/tree?sessionId=&path=&cursor=&limit= — R16 + R5,
  // with the R10 per-session root (card P2).
  app.get('/api/v1/workspace/tree', async (request) => {
    const query = request.query as Record<string, unknown>
    const page = parsePageQuery(query)
    const path = optionalString(query, 'path')
    const sessionId = optionalString(query, 'sessionId')
    assertRelativePath(path)
    return deps.workspace.tree({ ...(path === undefined ? {} : { path }), ...page }, sessionId)
  })

  // GET /api/v1/workspace/file?sessionId=&path= — the preview resource (R16).
  app.get('/api/v1/workspace/file', async (request) => {
    const query = request.query as Record<string, unknown>
    const path = requireString(query, 'path')
    const sessionId = optionalString(query, 'sessionId')
    assertRelativePath(path)
    return deps.workspace.file(path, sessionId)
  })

  // GET /api/v1/workspace/changes?sessionId=&cursor=&limit= — the R18 revert
  // universe; with a session id the session's own list (card P2).
  app.get('/api/v1/workspace/changes', async (request) => {
    const query = request.query as Record<string, unknown>
    const sessionId = optionalString(query, 'sessionId')
    return deps.workspace.changes(parsePageQuery(query), sessionId)
  })

  // GET /api/v1/workspace/diff?sessionId=&path= — unified diff (R16).
  app.get('/api/v1/workspace/diff', async (request) => {
    const query = request.query as Record<string, unknown>
    const path = requireString(query, 'path')
    const sessionId = optionalString(query, 'sessionId')
    assertRelativePath(path)
    return deps.workspace.diff(path, sessionId)
  })

  // POST /api/v1/workspace/revert — R18: path omitted = revert everything;
  // R35〔2026-12-03 补〕: the optional `sessionId` query parameter names the
  // session whose log receives the revert's `file.changed` frames. The
  // response stays a bare 204 either way.
  app.post('/api/v1/workspace/revert', async (request, reply) => {
    const parsed = RevertBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    const query = request.query as Record<string, unknown>
    const sessionId = optionalString(query, 'sessionId')
    const path = parsed.data.path
    assertRelativePath(path)
    await deps.workspace.revert(path, sessionId)
    return reply.code(204).send()
  })
}

/**
 * R16 syntactic half: paths are root-relative and must not traverse upward.
 * Absolute paths and any `..` segment answer 403 FORBIDDEN_PATH; escapes via
 * symlinks are the injected service's deeper check (same code).
 */
function assertRelativePath(path: string | undefined): void {
  if (path === undefined) return
  if (path.startsWith('/')) {
    throw new ApiError({
      code: 'FORBIDDEN_PATH',
      message: `path '${path}' is absolute; workspace paths are root-relative (R16)`,
    })
  }
  if (path.split('/').includes('..')) {
    throw new ApiError({
      code: 'FORBIDDEN_PATH',
      message: `path '${path}' escapes the workspace root (R16)`,
    })
  }
}
