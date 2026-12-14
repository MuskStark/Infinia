import type { UserRule } from '../permission/rules.js'

import type { RunnerContext, SessionServiceOptions } from './session-wiring.js'

/**
 * The project rules behind a session's tool decisions (S-03 R7/R12). With a
 * `projectRules` source the table is the one of the session's OWN root
 * (specs/projects R4), read live on every call; without one the static or
 * per-session `rules` option applies. Split out of `session-wiring.ts` for
 * the 500-line rule.
 */

/** A live reader of the session's rules table. */
export function projectRulesReader(
  options: SessionServiceOptions,
  context: RunnerContext,
): () => readonly UserRule[] {
  const source = options.projectRules
  if (source === undefined) return () => resolveRules(options, context.sessionId)
  return () => source.read(context.workspaceRoot())
}

/**
 * Lands an `allow-always` rule in the session's project table. A session
 * without a source or a root keeps nothing: `allow-always` is not offered
 * there (S-03 R14).
 */
export function projectRulePersister(
  options: SessionServiceOptions,
  context: RunnerContext,
): (rule: UserRule) => Promise<void> {
  return async (rule) => {
    const source = options.projectRules
    const root = context.workspaceRoot()
    if (source === undefined || root === null || root === '') return
    try {
      await source.append(root, rule)
    } catch (error) {
      // The call itself was approved for this once; the rule just does not
      // outlive it. Said, not thrown: a failing rules file must not fail the
      // tool result the user already approved.
      context.logger.warn('allow-always could not persist a project rule; applying it once instead', {
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
}

/** `options.rules`: a fixed table, or one resolved per session. */
export function resolveRules(options: SessionServiceOptions, sessionId: string): readonly UserRule[] {
  return typeof options.rules === 'function' ? options.rules(sessionId) : (options.rules ?? [])
}
