import type { ProjectService, WorkspaceService } from '@infinia/v2-agent'

import { createSessionRootResolvers } from './session-root.js'

/**
 * Card R7.2 (specs/mcp R32a): the built-in excel server resolves each call's
 * workspace like the workspace routes do — the session's project directory,
 * else the live host binding. Card R9.9 / R8.5 〔2026-12-11〕: a call
 * without a session (the tools page, `sessionId: null`) first takes the R9
 * default project's directory, then the live host binding. Behaviour-
 * preserving move out of `compose.ts` (same construction order); the
 * project service arrives through the late-bound holder.
 */

export interface ExcelRootsInput {
  /** Filled in by `compose.ts` once the project service exists. */
  projectsRef: { current: ProjectService | null }
  workspaceService: WorkspaceService
  /** The live host binding; `null` when unbound. */
  hostRoot: string | null
}

/** The workspace-root resolver the excel builtin reads per call. */
export function createExcelWorkspaceRootResolver(input: ExcelRootsInput): (sessionId: string | null) => Promise<string> {
  const excelRoots = createSessionRootResolvers({ projectsRef: input.projectsRef, workspaceService: input.workspaceService, hostRoot: input.hostRoot })
  return async (sessionId: string | null): Promise<string> => {
    if (sessionId !== null) return excelRoots.displayRoot(sessionId)
    // 〔2026-12-11 修订 · 卡 R8.5〕a session-less call takes the R9 default
    // project's directory first; without one, the live host binding.
    const projects = input.projectsRef.current
    if (projects !== null) {
      try {
        return (await projects.resolveDefaultProject()).directory
      } catch {
        // No default project (R9's UNPROCESSABLE_NO_PROJECT) or a broken
        // store: the live host binding stays the fallback (R32a 修订).
      }
    }
    return (await input.workspaceService.get()).rootPath ?? ''
  }
}
