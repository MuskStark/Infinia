import type { ProjectService, WorkspaceService } from '@infinia/v2-agent'

/**
 * Per-session workspace-root resolution for the composition root
 * (specs/projects R4/R8/R10, card P2): every consumer of "the workspace root"
 * asks through one of these resolvers instead of reading a process-wide
 * binding, so two sessions from different projects run their turns
 * concurrently against their own directories (E13).
 *
 * Two fallback flavours, matching today's semantics exactly:
 * - `turnRoot` — the turn stack (tools, broker, run-command cwd, snapshots,
 *   machine hooks). Legacy sessions keep the STATIC boot-time binding, which
 *   is what the agent stack read before this card (R8 原语义不变).
 * - `displayRoot` — the read-side seams (memory prompt key, `@` mentions,
 *   memory-extraction entries/ledger). Legacy sessions keep the LIVE binding,
 *   which is what these seams read before this card.
 */

/** What the resolvers read; `projectsRef` is filled in by `compose.ts`. */
export interface SessionRootWiring {
  /** Late-bound project service (built after the session stack). */
  projectsRef: { current: ProjectService | null }
  /** Live host binding (GET/PUT /workspace). */
  workspaceService: WorkspaceService
  /** Static boot-time binding (`--workspace`), the R8 turn-stack fallback. */
  hostRoot: string | null
}

export interface SessionRootResolvers {
  /**
   * The session's turn root (specs/projects R4): the owning project's
   * directory, else the static host binding. `null` = unbound.
   */
  turnRoot(sessionId: string): Promise<string | null>
  /**
   * The session's read-side root (specs/projects R4): the owning project's
   * directory, else the live host binding; `''` = unbound.
   */
  displayRoot(sessionId: string): Promise<string>
}

export function createSessionRootResolvers(wiring: SessionRootWiring): SessionRootResolvers {
  // R4/R10: the owning project's directory, or null when the session has no
  // project (or does not exist / the resolver failed — the callers then fall
  // back to the binding, exactly the R8 behaviour).
  const projectDirectoryOf = async (sessionId: string): Promise<string | null> => {
    const projects = wiring.projectsRef.current
    if (projects === null) return null
    try {
      const resolution = await projects.resolveWorkspaceRoot(sessionId)
      return resolution.kind === 'project' ? resolution.directory : null
    } catch {
      // Unknown session (SESSION_NOT_FOUND) or a broken store: the fallback
      // below keeps the session on the host binding (R8).
      return null
    }
  }
  return {
    turnRoot: async (sessionId) => (await projectDirectoryOf(sessionId)) ?? wiring.hostRoot,
    displayRoot: async (sessionId) =>
      (await projectDirectoryOf(sessionId)) ?? (await wiring.workspaceService.get()).rootPath ?? '',
  }
}
