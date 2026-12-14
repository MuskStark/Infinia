/**
 * Skill-domain error surface (spec S-08 工具契约 + S-15 error table):
 * `SKILL_NOT_FOUND` (404, unknown or shadowed-rejected id), `SKILL_DISABLED`
 * (a tool-side structured failure for an existing but disabled skill) and
 * `SKILL_BUILTIN_CONFLICT` (409, uninstalling a shipped skill). The server
 * maps the thrown `code` onto the HTTP status via `protocol/errors.ts`.
 */

export type SkillErrorCode =
  | 'SKILL_NOT_FOUND'
  | 'SKILL_DISABLED'
  | 'SKILL_BUILTIN_CONFLICT'
  /** 409, importing over an installed user skill (R14). */
  | 'SKILL_CONFLICT'
  /** 422, a folder that is not a skill (R14). */
  | 'UNPROCESSABLE_SKILL_INVALID'

export const SKILL_ERROR_CODES = [
  'SKILL_NOT_FOUND',
  'SKILL_DISABLED',
  'SKILL_BUILTIN_CONFLICT',
  'SKILL_CONFLICT',
  'UNPROCESSABLE_SKILL_INVALID',
] as const

/** Coded failure; no `details.path` — skill errors never point at a field. */
export class SkillError extends Error {
  readonly code: SkillErrorCode

  constructor(code: SkillErrorCode, message: string) {
    super(message)
    this.name = 'SkillError'
    this.code = code
  }
}
