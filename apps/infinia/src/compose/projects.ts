import { KvProjectStore, createNodeFsPort } from '@infinia/v2-adapters'
import { ProjectError, ProjectService } from '@infinia/v2-agent'
import type {
  ProjectSessionPort,
  SessionService,
  SettingsService,
  WorkspaceService,
} from '@infinia/v2-agent'
import type { Clock, Logger, Project, StorePort } from '@infinia/v2-protocol'

/**
 * The project block of the composition root (specs/projects, card P1): the
 * KV-backed project store over the shared SQLite store, the `ProjectService`
 * with the session seam implemented over the orchestrator (no import inside
 * the agent's project module — the port breaks the cycle), and the R9
 * `projects.lastProjectId` settings pointer.
 */

export interface ProjectsWiring {
  store: StorePort
  clock: Clock
  /** The session orchestrator backing the R5/R7 session seam. */
  sessions: SessionService
  /** The settings document owning the `projects.lastProjectId` group (R9). */
  settings: SettingsService
  /** The host-level binding backing the R9 fallback and R8 host resolution. */
  workspaceService: WorkspaceService
}

export interface WiredProjects {
  projects: ProjectService
}

export function wireProjects(wiring: ProjectsWiring): WiredProjects {
  // R5/R7 seam: membership, last activity and the delete cascade all read the
  // orchestrator's recovered fold states (boot recovery attaches every
  // persisted session, so the in-memory list is complete).
  const projectSessions: ProjectSessionPort = {
    sessionsOf: async (projectId) =>
      wiring.sessions
        .list()
        .filter((state) => state.projectId === projectId)
        .map((state) => state.id),
    lastActivityAt: async (projectId) => {
      const stamps = wiring.sessions
        .list()
        .filter((state) => state.projectId === projectId)
        .map((state) => state.updatedAt)
        .filter((ts): ts is string => ts !== null)
        .sort()
      return stamps.length > 0 ? (stamps[stamps.length - 1] ?? null) : null
    },
    delete: (sessionId) => wiring.sessions.remove(sessionId),
  }
  // R9 seam: the settings `projects.lastProjectId` pointer, read and written
  // through the ordinary document patch path.
  const lastProjectId = {
    get: async () => (await wiring.settings.get()).projects.lastProjectId,
    set: async (projectId: string | null) => {
      await wiring.settings.patch({ projects: { lastProjectId: projectId } })
    },
  }
  const projects = new ProjectService({
    projects: new KvProjectStore(wiring.store),
    store: wiring.store,
    fs: createNodeFsPort(),
    clock: wiring.clock,
    sessions: projectSessions,
    lastProjectId,
    hostRoot: async () => (await wiring.workspaceService.get()).rootPath,
  })
  return { projects }
}

/**
 * specs/projects R8a (card P2): make sure a real project exists for the given
 * directory — the existing project is reused (R2), a valid new directory gets
 * one created (name = the directory basename), and an invalid or unreadable
 * directory is skipped with a log line, never blocking boot or rebinding.
 * Returns the reused/created project, or `null` when skipped.
 */
export async function ensureHostDirectoryProject(
  projects: ProjectService,
  directory: string,
  logger?: Logger,
): Promise<Project | null> {
  const existing = await projects.getByDirectory(directory.trim().replace(/\/+$/, '') || directory)
  if (existing !== null) {
    logger?.debug('host directory already has its project (specs/projects R8a)', {
      directory,
      projectId: existing.id,
    })
    return existing
  }
  try {
    const created = await projects.create({ directory })
    logger?.info('created the project for the host-bound directory (specs/projects R8a)', {
      directory,
      projectId: created.id,
    })
    return created
  } catch (error) {
    // R8a: invalid/unreadable directory → skip with a log line, never block.
    // A duplicate is impossible after the read above, but any failure keeps
    // the same fail-open contract.
    logger?.warn('no project ensured for the host-bound directory (specs/projects R8a)', {
      directory,
      ...(error instanceof ProjectError ? { code: error.code } : {}),
      message: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}
