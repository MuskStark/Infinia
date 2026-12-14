import type { SessionRoutesDeps } from '@infinia/v2-server'

import { allChanges, paginate } from './changes.js'
import type { ChangeItem } from './changes.js'
import { ensureHostDirectoryProject } from './projects.js'
import { basenameOf, hasCode, sessionRootOf } from './route-helpers.js'
import type { RouteWiring } from './routes.js'


/** Workspace facet: R16/R17 direct; changes/diff merge across sessions. */
export function workspaceFacet(wiring: RouteWiring): SessionRoutesDeps['workspace'] {
  const workspace = wiring.workspace
  return {
    // specs/projects R10 (card P1, first sentence only): with `sessionId` the
    // session's effective root — the owning project's directory, else the
    // host-level binding. Unknown ids raise SESSION_NOT_FOUND before any read.
    get: async (sessionId?: string) => {
      if (sessionId === undefined) return workspace.get()
      const resolved = await wiring.projects.resolveWorkspaceRoot(sessionId)
      if (resolved.kind === 'project') {
        return { rootPath: resolved.directory, name: basenameOf(resolved.directory) }
      }
      return workspace.get()
    },
    // R17 host semantics unchanged. specs/projects R8a (card P2): the newly
    // bound directory gets its project ensured (reuse > create; an invalid
    // directory cannot happen — bind just refused it) so legacy sessions and
    // the R9 default always sit under a real project.
    bind: async (rootPath) => {
      const bound = await workspace.bind(rootPath)
      await ensureHostDirectoryProject(wiring.projects, rootPath)
      return bound
    },
    tree: async (query, sessionId) =>
      workspace.tree(query, await sessionRootOf(wiring, sessionId)),
    file: async (path, sessionId) =>
      workspace.file(path, await sessionRootOf(wiring, sessionId)),
    changes: async (query, sessionId) => {
      // specs/projects R10 (card P2): with a session the session's own list,
      // rooted at its project directory (or the host binding, R8).
      if (sessionId !== undefined) {
        const root = await sessionRootOf(wiring, sessionId)
        return workspace.changes(wiring.sessions.get(sessionId), query, root)
      }
      const merged = new Map<string, ChangeItem>()
      for (const state of wiring.sessions.list()) {
        for (const change of await allChanges(workspace, state)) {
          // R35 residual: the revert of a created file leaves a `removed`
          // record in the session log, but the file is gone from the
          // workspace — the change list only shows actionable changes.
          if (change.status === 'removed') continue
          const prior = merged.get(change.path)
          const next: ChangeItem = {
            path: change.path,
            status: change.status,
            additions: (prior?.additions ?? 0) + change.additions,
            deletions: (prior?.deletions ?? 0) + change.deletions,
          }
          if (prior?.baseline !== undefined || change.baseline !== undefined) {
            next.baseline = (prior?.baseline ?? false) || (change.baseline ?? false)
          }
          merged.set(change.path, next)
        }
      }
      const items = [...merged.values()].sort((a, b) => (a.path < b.path ? -1 : 1))
      return paginate(items, query, (change) => change.path)
    },
    diff: async (path, sessionId) => {
      // specs/projects R10 (card P2): with a session, that session's diff
      // under its own root; without, the cross-session host-level merge.
      if (sessionId !== undefined) {
        const root = await sessionRootOf(wiring, sessionId)
        return workspace.diff(wiring.sessions.get(sessionId), path, root)
      }
      let last: unknown
      for (const state of wiring.sessions.list()) {
        try {
          return await workspace.diff(state, path)
        } catch (error) {
          last = error
          if (!hasCode(error, 'FILE_NOT_FOUND')) throw error
        }
      }
      throw last
    },
    // R18/R35: the HTTP contract stays a bare 204. The RevertOutcome's frames
    // (one `file.changed` per rolled-back file) go through the session
    // pipeline instead of being discarded: appended to the log, folded into
    // the live state and published. With the route's `sessionId` query
    // parameter present it names the session whose log receives the frames
    // (R35〔2026-12-03 补〕); without it each frame goes to its own session.
    // specs/projects R10 (card P2): the same parameter also roots the
    // rollback in the session's project directory when it has one.
    revert: async (path: string | undefined, sessionId?: string) => {
      // Fail before any filesystem side effect when the target is unknown.
      if (sessionId !== undefined) wiring.sessions.get(sessionId)
      const root = await sessionRootOf(wiring, sessionId)
      const outcome = await workspace.revert(path, root)
      for (const frame of outcome.frames) {
        await wiring.appendSessionEvent(sessionId === undefined ? frame : { ...frame, sessionId })
      }
    },
  }
}
