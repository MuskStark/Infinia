import { createContext, useContext } from 'react'

/**
 * The session whose project directory the workspace UI reads (specs/projects
 * R10). A session bound to a project works in that project's folder, which
 * may differ from the host-level binding: every tree, preview, change and
 * revert request under this provider names the session. `undefined` means the
 * host binding, as before.
 */
export const WorkspaceSessionContext = createContext<string | undefined>(undefined)

/** The session the surrounding workspace UI is scoped to, if any. */
export function useWorkspaceSession(): string | undefined {
  return useContext(WorkspaceSessionContext)
}

/** The query parameters that scope one workspace request to that session. */
export function sessionScopeOf(sessionId: string | undefined): { sessionId?: string } {
  return sessionId === undefined ? {} : { sessionId }
}
