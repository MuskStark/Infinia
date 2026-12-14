import { z } from 'zod'
import { ProjectSchema, type CreateProjectBody, type Project } from '@infinia/v2-protocol'

import { buildQuery, fetchResource, fetchVoid, type ApiContext, type RequestOptions } from './http.js'

/** The projects list has no pagination (specs/projects 路由表): `{items}` only. */
const ProjectListSchema = z.strictObject({ items: z.array(ProjectSchema) })

/**
 * Project routes (specs/projects 路由表, card P3 client half): the R5-ordered
 * list, R1/R2 creation, get, the R6 rename and the R7 delete. `directory`
 * never rides a mutation — switching directories means creating a new project.
 */
export function createProjectsApi(ctx: ApiContext) {
  return {
    /** GET /projects — most recent activity first (R5; the order is the server's). */
    listProjects(options: RequestOptions = {}): Promise<{ items: Project[] }> {
      return fetchResource(ctx, ProjectListSchema, 'GET', '/api/v1/projects', {}, options.signal)
    },

    /** POST /projects — 201 with the full Project (E1); `name` is optional (R1). */
    createProject(body: CreateProjectBody, options: RequestOptions = {}): Promise<Project> {
      return fetchResource(ctx, ProjectSchema, 'POST', '/api/v1/projects', { body }, options.signal)
    },

    /** GET /projects/:id — unknown ids raise PROJECT_NOT_FOUND. */
    getProject(projectId: string, options: RequestOptions = {}): Promise<Project> {
      return fetchResource(
        ctx,
        ProjectSchema,
        'GET',
        `/api/v1/projects/${encodeURIComponent(projectId)}`,
        {},
        options.signal,
      )
    },

    /** PATCH /projects/:id {name} — R6; `directory` is immutable (E8). */
    renameProject(projectId: string, name: string, options: RequestOptions = {}): Promise<Project> {
      return fetchResource(
        ctx,
        ProjectSchema,
        'PATCH',
        `/api/v1/projects/${encodeURIComponent(projectId)}`,
        { body: { name } },
        options.signal,
      )
    },

    /** DELETE /projects/:id — 204; `deleteSessions` rides the query (R7/E9). */
    removeProject(
      projectId: string,
      options: RequestOptions & { deleteSessions?: boolean } = {},
    ): Promise<void> {
      const { deleteSessions, ...requestOptions } = options
      return fetchVoid(
        ctx,
        'DELETE',
        `/api/v1/projects/${encodeURIComponent(projectId)}`,
        {
          query: deleteSessions === true ? buildQuery({ deleteSessions: 'true' }) : '',
        },
        requestOptions.signal,
      )
    },
  }
}

export type ProjectsApi = ReturnType<typeof createProjectsApi>
