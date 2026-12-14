/**
 * Error codes raised by the workspace service (S-15 R16/R17/R18, card 核心
 * 补全 item 4; snapshot policy R32–R35, card 工作区快照): escaping or absolute
 * paths (R16), missing targets (R16/R7), operations on an unbound workspace
 * (R17), a failed rebind (R17/E18) and a revert without usable snapshots
 * (R35: no snapshot store wired, nothing changed by tools, or only records a
 * previous revert already consumed). `UNPROCESSABLE_WORKSPACE_NO_SNAPSHOT`
 * maps to 422 through the `UNPROCESSABLE_` prefix (§3.2, S-15 错误码全集).
 */
export type WorkspaceErrorCode =
  | 'FORBIDDEN_PATH'
  | 'FILE_NOT_FOUND'
  | 'UNPROCESSABLE_WORKSPACE_UNBOUND'
  | 'UNPROCESSABLE_WORKSPACE_ROOT'
  | 'UNPROCESSABLE_WORKSPACE_NO_SNAPSHOT'

/** Error with a stable machine-readable code for the workspace domain. */
export class WorkspaceError extends Error {
  readonly code: WorkspaceErrorCode

  constructor(code: WorkspaceErrorCode, message: string) {
    super(message)
    this.name = 'WorkspaceError'
    this.code = code
  }
}
