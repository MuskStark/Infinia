import type { FastifyInstance } from 'fastify'

import { CreateProjectBodySchema, UpdateProjectBodySchema } from '@infinia/v2-protocol'
import type { CreateProjectBody, Project } from '@infinia/v2-protocol'

import { invalidBody, invalidQuery } from './helpers.js'

/**
 * Project-domain routes (specs/projects 路由表, card P1): the R5-ordered list,
 * R1/R2 creation, get, the R6 rename and the R7 delete. Handlers parse the
 * request and call the injected service — all R1–R9 judgements live in the
 * agent's `ProjectService`; project changes publish no SSE events (R11).
 */
export interface ProjectRoutesDeps {
  /** All projects, already R5-ordered by the service. */
  list(): Promise<Project[]>
  create(body: CreateProjectBody): Promise<Project>
  get(projectId: string): Promise<Project>
  rename(projectId: string, name: string): Promise<Project>
  remove(projectId: string, options: { deleteSessions: boolean }): Promise<void>
}

export function registerProjectRoutes(app: FastifyInstance, deps: ProjectRoutesDeps): void {
  // GET /api/v1/projects — R5: the service orders by most recent session
  // activity; the route table fixes the response as `{items}` (no pagination).
  app.get('/api/v1/projects', async () => ({ items: await deps.list() }))

  // POST /api/v1/projects — 201 (E1); R1's directory probe and R2's duplicate
  // check run in the service (PROJECT_DIRECTORY_INVALID / _DUPLICATE).
  app.post('/api/v1/projects', async (request, reply) => {
    const parsed = CreateProjectBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    const created = await deps.create(parsed.data)
    reply.code(201)
    return created
  })

  // GET /api/v1/projects/:id — 200; unknown ids raise PROJECT_NOT_FOUND.
  app.get('/api/v1/projects/:id', async (request) => {
    const { id } = request.params as { id: string }
    return deps.get(id)
  })

  // PATCH /api/v1/projects/:id — R6/E8: the strict body schema already
  // refuses a `directory` field; the service validates the trimmed name.
  app.patch('/api/v1/projects/:id', async (request) => {
    const { id } = request.params as { id: string }
    const parsed = UpdateProjectBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    return deps.rename(id, parsed.data.name)
  })

  // DELETE /api/v1/projects/:id?deleteSessions= — R7/E9: 204; the project
  // must be empty unless the cascade is requested (PROJECT_NOT_EMPTY).
  app.delete('/api/v1/projects/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    const query = request.query as Record<string, unknown>
    const deleteSessions = parseDeleteSessions(query)
    await deps.remove(id, { deleteSessions })
    return reply.code(204).send()
  })
}

/** `deleteSessions` query parameter: `true`/`false`; absent reads as `false` (R7). */
function parseDeleteSessions(query: Record<string, unknown>): boolean {
  const value = query['deleteSessions']
  if (value === undefined) return false
  if (value === 'true') return true
  if (value === 'false') return false
  throw invalidQuery('deleteSessions')
}
