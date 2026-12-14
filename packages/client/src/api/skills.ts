import {
  DiscoverSkillListSchema,
  ExportSkillsBodySchema,
  ExportSkillsResultSchema,
  ImportSkillBodySchema,
  SkillListSchema,
  SkillSchema,
  type DiscoverSkillList,
  type ExportSkillsBody,
  type ExportSkillsResult,
  type ImportSkillBody,
  type Skill,
  type SkillList,
  type UpdateSkillBody,
} from '@infinia/v2-protocol'

import {
  buildQuery,
  fetchResource,
  fetchVoid,
  type ApiContext,
  type PageParams,
  type RequestOptions,
} from './http.js'

/**
 * Skill routes (S-15 路由表「技能」域, 3 routes). First tier: list with a
 * title query, a single enabled toggle and the R39 uninstall (builtin → 409
 * SKILL_BUILTIN_CONFLICT).
 */

export interface ListSkillsParams extends PageParams {
  query?: string | undefined
}

export function createSkillsApi(ctx: ApiContext) {
  return {
    /** GET /skills. */
    listSkills(
      params: ListSkillsParams = {},
      options: RequestOptions = {},
    ): Promise<SkillList> {
      return fetchResource(
        ctx,
        SkillListSchema,
        'GET',
        '/api/v1/skills',
        { query: buildQuery({ query: params.query, cursor: params.cursor, limit: params.limit }) },
        options.signal,
      )
    },

    /** GET /skills/discover — other agents' skills not installed here (specs/skills R15). */
    discoverSkills(options: RequestOptions = {}): Promise<DiscoverSkillList> {
      return fetchResource(ctx, DiscoverSkillListSchema, 'GET', '/api/v1/skills/discover', {}, options.signal)
    },

    /** POST /skills/import — a folder becomes a user skill (specs/skills R14). */
    importSkill(body: ImportSkillBody, options: RequestOptions = {}): Promise<Skill> {
      return fetchResource(ctx, SkillSchema, 'POST', '/api/v1/skills/import', { body }, options.signal)
    },

    /** POST /skills/export — every enabled skill into a directory (specs/skills R16). */
    exportSkills(body: ExportSkillsBody, options: RequestOptions = {}): Promise<ExportSkillsResult> {
      return fetchResource(ctx, ExportSkillsResultSchema, 'POST', '/api/v1/skills/export', { body }, options.signal)
    },

    /** PATCH /skills/:id — the enabled toggle. */
    updateSkill(id: string, body: UpdateSkillBody, options: RequestOptions = {}): Promise<Skill> {
      return fetchResource(
        ctx,
        SkillSchema,
        'PATCH',
        `/api/v1/skills/${encodeURIComponent(id)}`,
        { body },
        options.signal,
      )
    },

    /** DELETE /skills/:id — the R39 uninstall (204; builtin rejects with 409). */
    deleteSkill(id: string, options: RequestOptions = {}): Promise<void> {
      return fetchVoid(
        ctx,
        'DELETE',
        `/api/v1/skills/${encodeURIComponent(id)}`,
        {},
        options.signal,
      )
    },
  }
}

export type SkillsApi = ReturnType<typeof createSkillsApi>
