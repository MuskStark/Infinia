import type { FastifyInstance } from 'fastify'

import { ApiError } from '../errors.js'
import { invalidQuery } from './helpers.js'

/**
 * Background-task routes (specs/http/SPEC.md 路由表「会话」+ RULES.md R44,
 * card C33): the read-only views over a session's task registry — the same
 * records and output slices the `task-output` / `task-stop` tools serve.
 * Registered only when the composition root wires the `tasks` facet.
 */

/** Route seam of the background-task card (card C33; stop added by W3). */
export interface TaskRoutesDeps {
  /** Session existence check; a coded `SESSION_NOT_FOUND` carrier → 404. */
  readonly sessions: {
    get(sessionId: string): unknown
  }
  /** The session task hub of the composition root. */
  readonly tasks: {
    list(sessionId: string): unknown[]
    output(sessionId: string, taskId: string, offset?: number, limit?: number): Promise<unknown>
    /** Registry kill (R45); throws the coded `TASK_NOT_FOUND` carrier. */
    stop(sessionId: string, taskId: string): unknown
  }
}

/** The `limit` query clamp (R44: 1–65536, default 8192, out-of-range clamps). */
const OUTPUT_DEFAULT_LIMIT = 8_192
const OUTPUT_MAX_LIMIT = 65_536

/** Non-negative integer query parameter; malformed → INVALID_QUERY (R16). */
function optionalInt(query: Record<string, unknown>, field: string): number | undefined {
  const value = query[field]
  if (value === undefined) return undefined
  if (typeof value !== 'string' || !/^\d+$/.test(value)) throw invalidQuery(field)
  return Number(value)
}

export function registerTaskRoutes(app: FastifyInstance, deps: TaskRoutesDeps): void {
  // GET /api/v1/sessions/:id/tasks — R44: all records, newest first; the
  // registry is capped at 20 entries, so the envelope carries `nextCursor:null`
  // without real pagination.
  app.get('/api/v1/sessions/:id/tasks', async (request) => {
    const { id } = request.params as { id: string }
    deps.sessions.get(id)
    return { items: deps.tasks.list(id), nextCursor: null }
  })

  // GET /api/v1/sessions/:id/tasks/:taskId/output — R44: the byte-window view
  // (same shape as the task-output tool). Unknown session → 404 via the seam;
  // unknown task → 404 TASK_NOT_FOUND; an unreadable log surfaces as the coded
  // TASK_OUTPUT_UNAVAILABLE (outside the R4 status table → 500, per R4).
  app.get('/api/v1/sessions/:id/tasks/:taskId/output', async (request) => {
    const { id, taskId } = request.params as { id: string; taskId: string }
    deps.sessions.get(id)
    const query = request.query as Record<string, unknown>
    const offset = optionalInt(query, 'offset')
    const parsedLimit = optionalInt(query, 'limit')
    const limit =
      parsedLimit === undefined
        ? OUTPUT_DEFAULT_LIMIT
        : Math.min(OUTPUT_MAX_LIMIT, Math.max(1, parsedLimit))
    if (offset !== undefined && offset < 0) throw invalidQuery('offset')
    return deps.tasks.output(id, taskId, offset, limit)
  })

  // POST /api/v1/sessions/:id/tasks/:taskId/stop — R45 (card W3): the kill
  // goes through the session's registry; 202 carries the post-stop record.
  // Idempotent for finished tasks (still 202, record unchanged); unknown
  // session/task surface as the coded 404s via the seam.
  app.post('/api/v1/sessions/:id/tasks/:taskId/stop', async (request, reply) => {
    const { id, taskId } = request.params as { id: string; taskId: string }
    deps.sessions.get(id)
    return reply.code(202).send(await Promise.resolve(deps.tasks.stop(id, taskId)))
  })
}
