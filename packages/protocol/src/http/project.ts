import { z } from 'zod'

/**
 * Project resources and request bodies (specs/projects/SPEC.md 模型 + 路由表):
 * a project binds one local directory; conversations belong to a project.
 * `directory` is immutable — switching directories means creating a new
 * project (R6's `directory` rejection rides the strict body schemas).
 */

export const ProjectSchema = z.strictObject({
  /** `p_` prefix (specs/projects 模型). */
  id: z.string().startsWith('p_'),
  /** Defaults to the directory basename; renamable per R6. */
  name: z.string(),
  /** Absolute path; fixed after creation (R6). */
  directory: z.string(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})
export type Project = z.infer<typeof ProjectSchema>

/** POST /projects body (E1): `name` defaults to the directory basename. */
export const CreateProjectBodySchema = z.strictObject({
  directory: z.string(),
  name: z.string().optional(),
})
export type CreateProjectBody = z.infer<typeof CreateProjectBodySchema>

/**
 * PATCH /projects/:id body (R6/E8): the name is validated in the service
 * (trimmed 1–80 chars → INVALID_BODY); `directory` is not a field, so its
 * presence already fails this strict schema as INVALID_BODY.
 */
export const UpdateProjectBodySchema = z.strictObject({
  name: z.string(),
})
export type UpdateProjectBody = z.infer<typeof UpdateProjectBodySchema>
