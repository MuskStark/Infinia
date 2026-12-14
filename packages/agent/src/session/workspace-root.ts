import type { Logger } from '@infinia/v2-protocol'

import type { SessionServiceOptions } from './session-wiring.js'

/**
 * specs/projects R4 (card P2): the effective workspace root of one session —
 * the injected per-session resolver (the composition root binds
 * `ProjectService.resolveWorkspaceRoot`), falling back to the host-level
 * `workspaceRoot` option when absent, unresolved, or failed. Extracted from
 * the orchestrator for the 500-line rule.
 */
export async function resolveSessionWorkspaceRoot(
  options: SessionServiceOptions,
  sessionId: string,
  logger: Logger | undefined,
): Promise<string | null> {
  if (options.resolveWorkspaceRoot !== undefined) {
    try {
      const resolved = await options.resolveWorkspaceRoot(sessionId)
      if (resolved !== null) return resolved
    } catch (error) {
      logger?.warn('per-session workspace root unresolved; using the host binding', {
        sessionId,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
  return options.workspaceRoot ?? null
}
