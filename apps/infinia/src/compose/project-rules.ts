import { appendRule, loadRules } from '@infinia/v2-agent'
import type { ProjectRulesSource, UserRule } from '@infinia/v2-agent'
import type { FsPort, Logger } from '@infinia/v2-protocol'

/**
 * The project permission rules of the chat sessions (S-03 R7/R12):
 * `<root>/.infinia/permissions.json`, one table per project root. The session
 * stack asks for a table on every tool call, synchronously, so the tables
 * live in memory here and this module owns the disk:
 *
 * - `read` returns the loaded table; a root seen for the first time comes
 *   back empty and starts a load, so an unknown table never allows anything.
 * - `reload` re-reads a root's table. `wireAgentStack` calls it whenever a
 *   session registers, which is what picks up a file edited outside the app.
 * - `append` is the user's own `allow-always` decision: it writes the rule
 *   through the unsandboxed port and swaps in the resulting table.
 *
 * Workflow runs read the same file at host boot (`compose/workflows.ts`);
 * a rule added here reaches them after the next restart.
 */
export interface ProjectRules extends ProjectRulesSource {
  /** Re-reads the table of `root` from disk (missing or broken = empty, R22). */
  reload(root: string | null): Promise<void>
}

export function createProjectRules(options: { fs: FsPort; logger?: Logger }): ProjectRules {
  const tables = new Map<string, readonly UserRule[]>()
  const loading = new Map<string, Promise<void>>()

  const reload = (root: string | null): Promise<void> => {
    if (root === null || root === '') return Promise.resolve()
    const inFlight = loading.get(root)
    if (inFlight !== undefined) return inFlight
    const job = loadRules(options.fs, root, options.logger)
      .then((rules) => {
        tables.set(root, rules)
      })
      .catch(() => undefined)
      .finally(() => {
        loading.delete(root)
      })
    loading.set(root, job)
    return job
  }

  return {
    reload,
    read(root) {
      if (root === null || root === '') return []
      if (!tables.has(root) && !loading.has(root)) void reload(root)
      return tables.get(root) ?? []
    },
    async append(root, rule) {
      // The table on disk is the source of truth: read it fresh, so a rule
      // appended by another session or by the user is not overwritten.
      const updated = await appendRule(options.fs, root, rule, options.logger)
      tables.set(root, updated)
    },
  }
}
