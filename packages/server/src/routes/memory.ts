import type { FastifyInstance } from 'fastify'

import { MemoryError } from '@infinia/v2-agent'
import type { MemoryListQuery, MemoryPage, MemoryEntry } from '@infinia/v2-agent'

import { ApiError } from '../errors.js'
import { optionalString, parsePageQuery } from './helpers.js'

/**
 * Memory routes (specs/memory/SPEC.md「HTTP 路由」— the S-09 supplement to the
 * S-15 route table): list, create, patch (text-only) and delete. The service
 * arrives through this structural seam — the composition root passes the
 * agent's `MemoryService` plus its read-only workspace binding provider. The
 * tool-side `WORKSPACE_UNBOUND` surfaces here as 422
 * `UNPROCESSABLE_WORKSPACE_UNBOUND`; schema rejections keep their
 * `details.path`; unknown/unreachable ids are 404 `MEMORY_NOT_FOUND`.
 */

/** What the memory domain needs from the service (S-09 route table). */
export interface MemoryRouteDeps {
  /** `GET /api/v1/memory` — filtered, `createdAt` ascending, R5-paginated. */
  list(query: MemoryListQuery): Promise<MemoryPage>
  /** `POST /api/v1/memory` — validated body; throws coded `MemoryError`s. */
  create(body: unknown): Promise<MemoryEntry>
  /** `PATCH /api/v1/memory/:id` — text-only; unknown id → `MEMORY_NOT_FOUND`. */
  updateText(id: string, body: unknown): Promise<MemoryEntry>
  /** `DELETE /api/v1/memory/:id` — not idempotent (R8). */
  remove(id: string): Promise<void>
}

/**
 * Maps a coded domain error onto the S-15 envelope: the memory spec's
 * `WORKSPACE_UNBOUND` is the tool-domain name of the HTTP
 * `UNPROCESSABLE_WORKSPACE_UNBOUND` (E6); `path` becomes `details.path`.
 */
export function memoryErrorToApiError(error: unknown): unknown {
  if (!(error instanceof MemoryError)) return error
  const code = error.code === 'WORKSPACE_UNBOUND' ? 'UNPROCESSABLE_WORKSPACE_UNBOUND' : error.code
  return new ApiError({
    code,
    message: error.message,
    ...(error.path === undefined ? {} : { details: { path: error.path } }),
  })
}

export function registerMemoryRoutes(app: FastifyInstance, deps: MemoryRouteDeps): void {
  // GET /api/v1/memory?scope=&sessionId=&cursor=&limit= — the filtered list.
  app.get('/api/v1/memory', async (request) => {
    const query = request.query as Record<string, unknown>
    const scope = optionalString(query, 'scope')
    const sessionId = optionalString(query, 'sessionId')
    const listQuery: MemoryListQuery = {
      ...parsePageQuery(query),
      ...(scope === undefined ? {} : { scope: scope as MemoryListQuery['scope'] }),
      ...(sessionId === undefined ? {} : { sessionId }),
    }
    try {
      return await deps.list(listQuery)
    } catch (error) {
      throw memoryErrorToApiError(error)
    }
  })

  // POST /api/v1/memory — 201 with the full seven-field resource.
  app.post('/api/v1/memory', async (request, reply) => {
    try {
      const created = await deps.create(request.body)
      reply.code(201)
      return created
    } catch (error) {
      throw memoryErrorToApiError(error)
    }
  })

  // PATCH /api/v1/memory/:id — text-only update; unknown id → 404.
  app.patch('/api/v1/memory/:id', async (request) => {
    const { id } = request.params as { id: string }
    try {
      return await deps.updateText(id, request.body)
    } catch (error) {
      throw memoryErrorToApiError(error)
    }
  })

  // DELETE /api/v1/memory/:id — 204; unknown or unreachable id → 404.
  app.delete('/api/v1/memory/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    try {
      await deps.remove(id)
    } catch (error) {
      throw memoryErrorToApiError(error)
    }
    return reply.code(204).send()
  })
}
