import {
  ExportSkillsBodySchema,
  ImportSkillBodySchema,
  UpdateSkillBodySchema,
  type DiscoverSkillList,
  type DiscoveredSkill,
  type ExportSkillsResult,
  type Skill,
  type SkillList,
  type UpdateSkillBody,
} from '@infinia/v2-protocol'
import type { FastifyInstance } from 'fastify'

import { invalidBody, parsePageQuery } from './helpers.js'
import type { PageQuery } from './helpers.js'

/**
 * Skill routes (S-15 路由表「技能」+ the S-08 addition `DELETE /api/v1/skills/:id`):
 * list with `query` filtering and R5 pagination, enable/disable via
 * `{enabled}` and uninstall with the builtin-conflict rule. The service
 * arrives through this structural interface; the composition root passes the
 * agent's `SkillService`. Coded domain errors (`SKILL_NOT_FOUND` 404,
 * `SKILL_BUILTIN_CONFLICT` 409) carry a string `code`, which the global
 * envelope handler maps straight onto the S-15 error table.
 */

/** List query: R5 pagination plus the optional case-insensitive substring filter. */
export interface SkillsListQuery extends PageQuery {
  query?: string | undefined
}

/** What the skills domain needs from the service (S-08 接口 table). */
export interface SkillsRouteDeps {
  /** `GET /skills` — rescans, filters id/name/description, paginates. */
  list(query: SkillsListQuery): Promise<SkillList>
  /** `PATCH /skills/:id` — `{enabled}` already schema-validated. */
  update(id: string, body: UpdateSkillBody): Promise<Skill>
  /** `DELETE /skills/:id` — removes the directory and the state entry. */
  remove(id: string): Promise<void>
  /** specs/skills R14–R17: the settings page's import / discover / export. */
  transfer: {
    /** `POST /skills/import` — a folder becomes a user skill. */
    importDirectory(directory: string): Promise<Skill>
    /** `GET /skills/discover` — other agents' skills not installed here. */
    discoverExternal(): Promise<DiscoveredSkill[]>
    /** `POST /skills/export` — every enabled skill into a directory. */
    exportEnabled(directory: string): Promise<string[]>
  }
}

/** Optional `?query=` filter; absent, empty or non-string means "no filter". */
function parseQueryFilter(raw: Record<string, unknown>): string | undefined {
  const value = raw['query']
  return typeof value === 'string' && value !== '' ? value : undefined
}

export function registerSkillsRoutes(app: FastifyInstance, deps: SkillsRouteDeps): void {
  // GET /api/v1/skills — the service applies query/cursor/limit itself; each
  // request also triggers a rescan (S-08 R1).
  app.get('/api/v1/skills', async (request) => {
    const raw = request.query as Record<string, unknown>
    const page = parsePageQuery(raw)
    const query = parseQueryFilter(raw)
    return deps.list({ ...page, ...(query === undefined ? {} : { query }) })
  })

  // GET /api/v1/skills/discover — the other agents' skills (specs/skills R15).
  app.get('/api/v1/skills/discover', async () => ({ items: await deps.transfer.discoverExternal() }))

  // POST /api/v1/skills/import — 200 Skill; 409 SKILL_CONFLICT (an installed
  // user skill of the same id), 422 UNPROCESSABLE_SKILL_INVALID (not a skill
  // folder) (specs/skills R14).
  app.post('/api/v1/skills/import', async (request) => {
    const parsed = ImportSkillBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    return deps.transfer.importDirectory(parsed.data.directory)
  })

  // POST /api/v1/skills/export — every enabled skill copied into the
  // directory (specs/skills R16).
  app.post('/api/v1/skills/export', async (request) => {
    const parsed = ExportSkillsBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    const exported = await deps.transfer.exportEnabled(parsed.data.directory)
    const result: ExportSkillsResult = { exported, directory: parsed.data.directory }
    return result
  })

  // PATCH /api/v1/skills/:id — strict body validation (R6); unknown id → 404
  // SKILL_NOT_FOUND through the coded domain error.
  app.patch('/api/v1/skills/:id', async (request) => {
    const { id } = request.params as { id: string }
    const parsed = UpdateSkillBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    return deps.update(id, parsed.data)
  })

  // DELETE /api/v1/skills/:id — 204; builtin → 409 SKILL_BUILTIN_CONFLICT,
  // unknown id → 404 SKILL_NOT_FOUND (S-08 R9/E9/E10/E13); a filesystem
  // failure stays uncoded, so the envelope collapses to 500 with files intact.
  app.delete('/api/v1/skills/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    await deps.remove(id)
    return reply.code(204).send()
  })
}
