import type {
  Clock,
  FsPort,
  Project,
  ProjectRecord,
  ProjectStorePort,
  StorePort,
} from '@infinia/v2-protocol'

import { SessionError } from '../session/errors.js'
import { ProjectError } from './errors.js'

/**
 * Project domain service (specs/projects, card P1): every R1–R9 judgement —
 * R1/R2 directory validation and uniqueness, R5 activity ordering, R6 rename,
 * R7 delete (with the `deleteSessions` cascade), R9 default resolution.
 * Pure: I/O arrives through the injected `ProjectStorePort`, `FsPort`, the
 * session-log `StorePort` and the `ProjectSessionPort` seam — the session
 * orchestrator is never imported from here (the composition root implements
 * the seam over it, avoiding the dependency cycle).
 */

/** The effective workspace root of a session (specs/projects R4/R10). */
export type WorkspaceRootResolution =
  | { kind: 'project'; projectId: string; directory: string }
  | { kind: 'host' }

/**
 * The session-side seam the service needs. The composition root implements it
 * over the session orchestrator (list/remove) — the agent-internal project
 * module only sees this port, so no cycle arises.
 */
export interface ProjectSessionPort {
  /** Ids of the sessions whose folded `projectId` is the given project. */
  sessionsOf(projectId: string): Promise<string[]>

  /** ISO `updatedAt` of the project's most recently active session; `null` when it has none (R5). */
  lastActivityAt(projectId: string): Promise<string | null>

  /** Deletes one session together with its log (S-04 R21 semantics). */
  delete(sessionId: string): Promise<void>
}

/** R9 settings seam for the `projects.lastProjectId` pointer. */
export interface LastProjectIdPort {
  get(): Promise<string | null>
  set(projectId: string | null): Promise<void>
}

export interface ProjectServiceOptions {
  /** The persisted project records (KV `projects/` prefix, adapters). */
  projects: ProjectStorePort
  /**
   * The session-log store: `resolveWorkspaceRoot` scans one session's frames
   * for `session.project.set` (specs/projects R3) — no orchestrator import.
   */
  store: StorePort
  /** Directory existence/unreadability probe of R1 (no I/O in this module). */
  fs: FsPort
  clock: Clock
  /** New `p_` ids for `create`; defaults to a random prefixed id. */
  generateId?: () => string
  /** Session membership, activity and cascade-delete seam (R5/R7). */
  sessions: ProjectSessionPort
  /** The R9 "most recently used project" settings pointer. */
  lastProjectId: LastProjectIdPort
  /** R9 fallback: the host-level bound directory (`--workspace`/`PUT /workspace`). */
  hostRoot?: () => Promise<string | null>
}

/** R6: name must be 1–80 characters after trimming. */
const NAME_MIN = 1
const NAME_MAX = 80

/** `basename` of an absolute directory (the default project name, 模型). */
function basenameOf(directory: string): string {
  const trimmed = directory.length > 1 ? directory.replace(/\/+$/, '') : directory
  const cut = trimmed.lastIndexOf('/')
  const base = trimmed.slice(cut + 1)
  return base === '' ? directory : base
}

/** The `code` property of a port error, when it carries one. */
function portCodeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

export class ProjectService {
  private readonly projects: ProjectStorePort
  private readonly store: StorePort
  private readonly fs: FsPort
  private readonly clock: Clock
  private readonly generateId: () => string
  private readonly sessions: ProjectSessionPort
  private readonly lastProjectId: LastProjectIdPort
  private readonly hostRoot: (() => Promise<string | null>) | undefined

  constructor(options: ProjectServiceOptions) {
    this.projects = options.projects
    this.store = options.store
    this.fs = options.fs
    this.clock = options.clock
    this.generateId = options.generateId ?? defaultProjectId
    this.sessions = options.sessions
    this.lastProjectId = options.lastProjectId
    this.hostRoot = options.hostRoot
  }

  /**
   * `GET /projects` (R5/E14): every project, most recent session activity
   * first (the project's newest session `updatedAt`), projects without
   * sessions by `createdAt`; the id breaks ties deterministically.
   */
  async list(): Promise<Project[]> {
    const records = await this.projects.list()
    const decorated: { record: ProjectRecord; key: string }[] = []
    for (const record of records) {
      const activity = await this.sessions.lastActivityAt(record.id)
      decorated.push({ record, key: activity ?? record.createdAt })
    }
    return decorated
      .sort((a, b) => {
        if (a.key !== b.key) return a.key > b.key ? -1 : 1
        return a.record.id < b.record.id ? -1 : 1
      })
      .map((entry) => entry.record)
  }

  /** `GET /projects/:id`; unknown ids raise `PROJECT_NOT_FOUND`. */
  async get(projectId: string): Promise<Project> {
    const record = await this.projects.get(projectId)
    if (record === null) {
      throw new ProjectError('PROJECT_NOT_FOUND', `project '${projectId}' not found`)
    }
    return record
  }

  /**
   * The project bound to a directory (R2), or `null`. Used by the R8a boot
   * ensure (reuse instead of duplicate) and by the R9 host fallback path.
   */
  async getByDirectory(directory: string): Promise<Project | null> {
    return this.projects.getByDirectory(directory)
  }

  /**
   * `POST /projects` (R1/R2, E1–E3): the directory must be an absolute,
   * existing, readable directory (stored as given, trailing slashes
   * collapsed); a directory that already belongs to a project is a 409
   * carrying the existing project's id. Nothing is copied, nothing is
   * created on disk (R1).
   */
  async create(body: { directory: string; name?: string }): Promise<Project> {
    const directory = await this.resolveDirectory(body.directory)
    const existing = await this.projects.getByDirectory(directory)
    if (existing !== null) {
      throw new ProjectError(
        'PROJECT_DIRECTORY_DUPLICATE',
        `directory '${directory}' already belongs to project '${existing.id}'`,
      )
    }
    const now = this.timestamp()
    const record: ProjectRecord = {
      id: this.generateId(),
      name: await this.resolveName(body.name, directory),
      directory,
      createdAt: now,
      updatedAt: now,
    }
    await this.projects.create(record)
    return record
  }

  /**
   * `PATCH /projects/:id` (R6/E8): the trimmed name must be 1–80 characters
   * (`INVALID_BODY` at path `name`); `directory` is not accepted at all (the
   * strict body schema refuses it before the service is reached).
   */
  async rename(projectId: string, name: string): Promise<Project> {
    const trimmed = name.trim()
    if (trimmed.length < NAME_MIN || trimmed.length > NAME_MAX) {
      throw new ProjectError(
        'INVALID_BODY',
        `project name must be ${NAME_MIN}-${NAME_MAX} characters after trimming`,
        'name',
      )
    }
    const record = await this.get(projectId)
    const updated: ProjectRecord = { ...record, name: trimmed, updatedAt: this.timestamp() }
    await this.projects.update(updated)
    return updated
  }

  /**
   * `DELETE /projects/:id` (R7/E9): succeeds only when the project has no
   * sessions (`PROJECT_NOT_EMPTY` otherwise); `deleteSessions: true` deletes
   * every session and its log through the injected session port first. Only
   * the project record and session data go — the directory on disk is never
   * touched.
   */
  async remove(projectId: string, options: { deleteSessions?: boolean } = {}): Promise<void> {
    await this.get(projectId)
    const sessionIds = await this.sessions.sessionsOf(projectId)
    if (sessionIds.length > 0 && options.deleteSessions !== true) {
      throw new ProjectError(
        'PROJECT_NOT_EMPTY',
        `project '${projectId}' still owns ${sessionIds.length} session(s); pass deleteSessions=true to delete them too`,
      )
    }
    if (options.deleteSessions === true) {
      for (const sessionId of sessionIds) {
        await this.sessions.delete(sessionId)
      }
    }
    await this.projects.delete(projectId)
  }

  /**
   * R9/E12: the project a `projectId`-less `POST /sessions` defaults to —
   * the `lastProjectId` pointer when it still exists, else the project bound
   * to the host-level directory (when one exists); otherwise
   * `UNPROCESSABLE_NO_PROJECT`.
   */
  async resolveDefaultProject(): Promise<Project> {
    const lastId = await this.lastProjectId.get()
    if (lastId !== null) {
      const last = await this.projects.get(lastId)
      if (last !== null) return last
    }
    const root = (await this.hostRoot?.()) ?? null
    if (root !== null) {
      const host = await this.projects.getByDirectory(root)
      if (host !== null) return host
    }
    throw new ProjectError(
      'UNPROCESSABLE_NO_PROJECT',
      'no project to default to; create a project first (specs/projects R9)',
    )
  }

  /** R9: records the "most recently used" pointer; the id must exist. */
  async setLastProjectId(projectId: string): Promise<void> {
    await this.get(projectId)
    await this.lastProjectId.set(projectId)
  }

  /**
   * R4/R10 (card P1 exposes it; the turn stack wires it in card P2): the
   * workspace root a session's turn must use — the owning project's
   * directory, or the host-level binding when the session carries no
   * project. Unknown sessions raise `SESSION_NOT_FOUND` (R10).
   */
  async resolveWorkspaceRoot(sessionId: string): Promise<WorkspaceRootResolution> {
    const frames = await this.store.read(sessionId)
    if (frames.length === 0) {
      throw new SessionError('SESSION_NOT_FOUND', `session '${sessionId}' not found`)
    }
    for (const frame of frames) {
      if (frame.type !== 'session.project.set') continue
      const project = await this.projects.get(frame.payload.projectId)
      // Defensive: the API never leaves a session pointing at a deleted
      // project (R7), so a missing record falls back to the host binding.
      if (project === null) return { kind: 'host' }
      return { kind: 'project', projectId: project.id, directory: project.directory }
    }
    return { kind: 'host' }
  }

  // --- internals -------------------------------------------------------------

  /** R1: absolute, existing, readable directory (trailing slashes collapse). */
  private async resolveDirectory(raw: string): Promise<string> {
    const trimmed = raw.trim()
    if (!trimmed.startsWith('/')) {
      throw new ProjectError(
        'PROJECT_DIRECTORY_INVALID',
        `project directory '${raw}' must be an absolute path (specs/projects R1)`,
      )
    }
    const directory = trimmed.length > 1 ? trimmed.replace(/\/+$/, '') : '/'
    let stat
    try {
      stat = await this.fs.stat(directory, '.')
    } catch (error) {
      const code = portCodeOf(error)
      if (code === 'NOT_FOUND') {
        throw new ProjectError('PROJECT_DIRECTORY_INVALID', `no such directory: ${directory}`)
      }
      throw new ProjectError(
        'PROJECT_DIRECTORY_INVALID',
        `cannot read project directory '${directory}': ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    if (stat === null || stat.kind !== 'directory') {
      throw new ProjectError('PROJECT_DIRECTORY_INVALID', `not a directory: ${directory}`)
    }
    return directory
  }

  /** An explicit name obeys the R6 rule; the default is the directory basename. */
  private resolveName(name: string | undefined, directory: string): string {
    if (name === undefined) return basenameOf(directory)
    const trimmed = name.trim()
    if (trimmed.length < NAME_MIN || trimmed.length > NAME_MAX) {
      throw new ProjectError(
        'INVALID_BODY',
        `project name must be ${NAME_MIN}-${NAME_MAX} characters after trimming`,
        'name',
      )
    }
    return trimmed
  }

  private timestamp(): string {
    return new Date(this.clock.now()).toISOString()
  }
}

/** New project id (`p_` prefix, specs/projects 模型). */
export function defaultProjectId(): string {
  const random = Math.random().toString(36).slice(2, 10)
  return `p_${Date.now().toString(36)}${random}`
}
