import { z } from 'zod'

import { ListEnvelopeSchema, type ListEnvelope } from './common.js'

export const SkillSources = ['builtin', 'user', 'project'] as const
export const SkillSourceSchema = z.enum(SkillSources)
export type SkillSource = (typeof SkillSources)[number]

export const SkillSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  enabled: z.boolean(),
  /** Enum aligned with S-08. */
  source: SkillSourceSchema,
  /** The winning copy's folder (specs/skills R15: open it / export it). */
  directory: z.string().min(1),
})
export type Skill = z.infer<typeof SkillSchema>

/** GET /skills — `{ items: Skill[], nextCursor }`. */
export const SkillListSchema = ListEnvelopeSchema(SkillSchema)
export type SkillList = ListEnvelope<Skill>

/** A skill folder found on disk (specs/skills R14–R17). */
export const SkillFolderSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  directory: z.string().min(1),
})
export type SkillFolder = z.infer<typeof SkillFolderSchema>

/** `POST /skills/import` body — a folder holding a valid `SKILL.md` (R14). */
export const ImportSkillBodySchema = z.strictObject({ directory: z.string().min(1) })
export type ImportSkillBody = z.infer<typeof ImportSkillBodySchema>

/** One row of `GET /skills/discover` (R15). */
export const DiscoveredSkillSchema = SkillFolderSchema.extend({
  /** The agent whose directory holds it. */
  agent: z.string(),
})
export type DiscoveredSkill = z.output<typeof DiscoveredSkillSchema>

export const DiscoverSkillListSchema = z.strictObject({ items: z.array(DiscoveredSkillSchema) })
export type DiscoverSkillList = z.infer<typeof DiscoverSkillListSchema>

/** `POST /skills/export` body — every enabled skill lands in `<directory>/<id>` (R16). */
export const ExportSkillsBodySchema = z.strictObject({ directory: z.string().min(1) })
export type ExportSkillsBody = z.infer<typeof ExportSkillsBodySchema>

export const ExportSkillsResultSchema = z.strictObject({
  /** The exported skill ids, ascending. */
  exported: z.array(z.string()),
  directory: z.string(),
})
export type ExportSkillsResult = z.infer<typeof ExportSkillsResultSchema>

/** PATCH /skills/:id body. */
export const UpdateSkillBodySchema = z.strictObject({
  enabled: z.boolean(),
})
export type UpdateSkillBody = z.infer<typeof UpdateSkillBodySchema>
