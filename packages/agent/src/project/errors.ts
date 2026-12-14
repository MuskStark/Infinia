/**
 * Error codes raised by the project domain (specs/projects R1–R9, card P1).
 * HTTP status mapping stays in the protocol error table: `PROJECT_NOT_FOUND`
 → 404, `PROJECT_DIRECTORY_DUPLICATE` / `PROJECT_NOT_EMPTY` → 409,
 * `PROJECT_DIRECTORY_INVALID` / `UNPROCESSABLE_NO_PROJECT` → 422, and the
 * R6 name rule rides the shared `INVALID_BODY` (400).
 */
export type ProjectErrorCode =
  | 'PROJECT_NOT_FOUND'
  | 'PROJECT_DIRECTORY_INVALID'
  | 'PROJECT_DIRECTORY_DUPLICATE'
  | 'PROJECT_NOT_EMPTY'
  | 'UNPROCESSABLE_NO_PROJECT'
  | 'INVALID_BODY'

/** Error with a stable machine-readable `code` and optional field `path`. */
export class ProjectError extends Error {
  readonly code: ProjectErrorCode
  /** Field path for body-shaped failures (e.g. `name`), mirroring SettingsError. */
  readonly path: string | undefined

  constructor(code: ProjectErrorCode, message: string, path?: string) {
    super(message)
    this.name = 'ProjectError'
    this.code = code
    this.path = path
  }
}
