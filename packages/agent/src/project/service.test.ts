import { describe, expect, it } from 'vitest'

import { FakeClock, FakeFsPort, FakeStorePort, PortError } from '@infinia/v2-protocol'
import type { ProjectRecord, ProjectStorePort } from '@infinia/v2-protocol'

import { ProjectError } from './errors.js'
import { ProjectService } from './service.js'
import type { LastProjectIdPort, ProjectSessionPort } from './service.js'

/**
 * ProjectService unit tests (specs/projects R1–R9, card P1): the E1–E3
 * create rules, R5/E14 ordering, R6/E8 rename, R7/E9 delete + cascade, R9/E12
 * default resolution and the R4/R10 `resolveWorkspaceRoot`. Directory I/O
 * rides a root-tracking wrapper around `FakeFsPort` (the fake itself answers
 * `stat(root, '.')` as a directory regardless of root existence).
 */

const T0 = Date.UTC(2026, 11, 1, 8, 0, 0)

/** FakeFsPort answers `stat(root, '.')` for every root; the wrapper models which roots exist. */
class RootAwareFsPort extends FakeFsPort {
  readonly existing = new Set<string>(['/tmp/proj-a', '/tmp/proj-b'])
  /** Roots that exist but are files, not directories. */
  readonly fileRoots = new Set<string>()
  readonly denied = new Set<string>()

  override async stat(
    root: string,
    path: string,
  ): Promise<{ kind: 'file' | 'directory' | 'symlink' | 'other'; size: number } | null> {
    if (path === '.') {
      if (this.denied.has(root)) {
        throw new PortError('PERMISSION_DENIED', `'${root}' is not readable`)
      }
      if (this.fileRoots.has(root)) return { kind: 'file', size: 0 }
      if (!this.existing.has(root)) return null
      return { kind: 'directory', size: 0 }
    }
    return super.stat(root, path)
  }
}

/** In-memory ProjectStorePort over the same shape the KV adapter persists. */
class FakeProjectStore implements ProjectStorePort {
  private readonly records = new Map<string, ProjectRecord>()

  async list(): Promise<ProjectRecord[]> {
    return [...this.records.values()].sort((a, b) => (a.id < b.id ? -1 : 1))
  }

  async get(projectId: string): Promise<ProjectRecord | null> {
    return this.records.get(projectId) ?? null
  }

  async getByDirectory(directory: string): Promise<ProjectRecord | null> {
    for (const record of this.records.values()) {
      if (record.directory === directory) return record
    }
    return null
  }

  async create(project: ProjectRecord): Promise<void> {
    this.records.set(project.id, project)
  }

  async update(project: ProjectRecord): Promise<void> {
    this.records.set(project.id, project)
  }

  async delete(projectId: string): Promise<void> {
    this.records.delete(projectId)
  }
}

interface WorldOptions {
  /** Initial `projects.lastProjectId` settings value (mutable via the holder). */
  lastProjectId?: string | null
  hostRoot?: string | null
  sessions?: { id: string; projectId: string | null; updatedAt: string }[]
}

function world(options: WorldOptions = {}) {
  const clock = new FakeClock(T0)
  const fs = new RootAwareFsPort()
  const store = new FakeStorePort()
  const projects = new FakeProjectStore()
  const deleted: string[] = []
  const sessions: ProjectSessionPort = {
    sessionsOf: async (projectId) =>
      (options.sessions ?? [])
        .filter((session) => session.projectId === projectId)
        .map((session) => session.id),
    lastActivityAt: async (projectId) => {
      const stamps = (options.sessions ?? [])
        .filter((session) => session.projectId === projectId)
        .map((session) => session.updatedAt)
        .sort()
      return stamps.length > 0 ? stamps[stamps.length - 1]! : null
    },
    delete: async (sessionId) => {
      deleted.push(sessionId)
    },
  }
  const holder: { current: string | null } = { current: options.lastProjectId ?? null }
  const lastProjectId: LastProjectIdPort = {
    get: async () => holder.current,
    set: async (projectId) => {
      holder.current = projectId
    },
  }
  const service = new ProjectService({
    projects,
    store,
    fs,
    clock,
    generateId: (() => {
      let n = 0
      return () => `p_${String(++n).padStart(2, '0')}`
    })(),
    sessions,
    lastProjectId,
    ...(options.hostRoot !== undefined ? { hostRoot: async () => options.hostRoot ?? null } : {}),
  })
  return { service, projects, store, fs, deleted, holder, clock }
}

function seedLog(
  store: FakeStorePort,
  sessionId: string,
  projectId: string | null,
): Promise<void> {
  return (async () => {
    await store.append(sessionId, {
      ts: '2026-12-01T08:00:00.000Z',
      sessionId,
      turnId: null,
      type: 'session.created',
      payload: { sessionId },
    })
    if (projectId !== null) {
      await store.append(sessionId, {
        ts: '2026-12-01T08:00:00.000Z',
        sessionId,
        turnId: null,
        type: 'session.project.set',
        payload: { projectId },
      })
    }
  })()
}

describe('ProjectService.create (R1/R2, E1–E3)', () => {
  it('E1: creates a project for an existing directory, name defaulting to the basename', async () => {
    const { service } = world()
    const project = await service.create({ directory: '/tmp/proj-a' })
    expect(project.id).toMatch(/^p_/)
    expect(project.name).toBe('proj-a')
    expect(project.directory).toBe('/tmp/proj-a')
    expect(project.createdAt).toBe('2026-12-01T08:00:00.000Z')
  })

  it('E2: a missing directory is PROJECT_DIRECTORY_INVALID; nothing is created on disk', async () => {
    const { service, projects } = world()
    await expect(service.create({ directory: '/tmp/missing' })).rejects.toMatchObject({
      name: 'ProjectError',
      code: 'PROJECT_DIRECTORY_INVALID',
    })
    expect(await projects.list()).toEqual([])
  })

  it('E2: a non-directory and an unreadable path share the code, message naming the cause', async () => {
    const { service, fs } = world()
    fs.fileRoots.add('/tmp/a-file')
    await expect(service.create({ directory: '/tmp/a-file' })).rejects.toMatchObject({
      code: 'PROJECT_DIRECTORY_INVALID',
    })
    fs.denied.add('/tmp/secret')
    await expect(service.create({ directory: '/tmp/secret' })).rejects.toMatchObject({
      code: 'PROJECT_DIRECTORY_INVALID',
    })
  })

  it('E2: a relative directory is PROJECT_DIRECTORY_INVALID', async () => {
    const { service } = world()
    await expect(service.create({ directory: 'tmp/proj-a' })).rejects.toMatchObject({
      code: 'PROJECT_DIRECTORY_INVALID',
    })
  })

  it('E3: a second project on the same directory is a 409 carrying the existing id', async () => {
    const { service } = world()
    const first = await service.create({ directory: '/tmp/proj-a' })
    await expect(service.create({ directory: '/tmp/proj-a' })).rejects.toMatchObject({
      code: 'PROJECT_DIRECTORY_DUPLICATE',
      message: expect.stringContaining(first.id),
    })
  })
})

describe('ProjectService.get / rename (R6, E8)', () => {
  it('answers PROJECT_NOT_FOUND for an unknown id', async () => {
    const { service } = world()
    await expect(service.get('p_missing')).rejects.toMatchObject({ code: 'PROJECT_NOT_FOUND' })
  })

  it('E8: a blank name is INVALID_BODY at path name; a trimmed rename lands', async () => {
    const { service } = world()
    await service.create({ directory: '/tmp/proj-a' })
    await expect(service.rename('p_01', '   ')).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'name',
    })
    const renamed = await service.rename('p_01', '  重命名  ')
    expect(renamed.name).toBe('重命名')
    expect(renamed.updatedAt).toBe('2026-12-01T08:00:00.000Z')
    expect((await service.get('p_01')).name).toBe('重命名')
  })

  it('E8: a name longer than 80 characters is INVALID_BODY', async () => {
    const { service } = world()
    await service.create({ directory: '/tmp/proj-a' })
    await expect(service.rename('p_01', 'x'.repeat(81))).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'name',
    })
  })
})

describe('ProjectService.list (R5, E14)', () => {
  it('E14: the project with the later session activity comes first', async () => {
    const { service } = world({
      sessions: [
        { id: 's_a', projectId: 'p_01', updatedAt: '2026-12-02T08:00:00.000Z' },
        { id: 's_b1', projectId: 'p_02', updatedAt: '2026-12-01T09:00:00.000Z' },
        { id: 's_b2', projectId: 'p_02', updatedAt: '2026-12-03T08:00:00.000Z' },
      ],
    })
    await service.create({ directory: '/tmp/proj-a' }) // p_01
    await service.create({ directory: '/tmp/proj-b' }) // p_02
    expect((await service.list()).map((project) => project.id)).toEqual(['p_02', 'p_01'])
  })

  it('a project without sessions orders by createdAt; ties break by id', async () => {
    const { service } = world()
    await service.create({ directory: '/tmp/proj-a' }) // p_01, createdAt T0
    await service.create({ directory: '/tmp/proj-b' }) // p_02, same tick
    expect((await service.list()).map((project) => project.id)).toEqual(['p_01', 'p_02'])
  })
})

describe('ProjectService.remove (R7, E9)', () => {
  it('E9: a project with sessions is PROJECT_NOT_EMPTY', async () => {
    const { service } = world({
      sessions: [{ id: 's_1', projectId: 'p_01', updatedAt: '2026-12-01T08:00:00.000Z' }],
    })
    await service.create({ directory: '/tmp/proj-a' })
    await expect(service.remove('p_01')).rejects.toMatchObject({ code: 'PROJECT_NOT_EMPTY' })
  })

  it('E9: deleteSessions=true deletes every session through the session port, then the record', async () => {
    const { service, deleted, projects } = world({
      sessions: [
        { id: 's_1', projectId: 'p_01', updatedAt: '2026-12-01T08:00:00.000Z' },
        { id: 's_2', projectId: 'p_01', updatedAt: '2026-12-02T08:00:00.000Z' },
      ],
    })
    await service.create({ directory: '/tmp/proj-a' })
    await service.remove('p_01', { deleteSessions: true })
    expect(deleted).toEqual(['s_1', 's_2'])
    expect(await projects.get('p_01')).toBeNull()
  })

  it('deletes an empty project outright; unknown ids stay PROJECT_NOT_FOUND', async () => {
    const { service } = world()
    await service.create({ directory: '/tmp/proj-a' })
    await service.remove('p_01')
    await expect(service.get('p_01')).rejects.toMatchObject({ code: 'PROJECT_NOT_FOUND' })
    await expect(service.remove('p_missing')).rejects.toMatchObject({ code: 'PROJECT_NOT_FOUND' })
  })
})

describe('ProjectService.resolveDefaultProject (R9, E12)', () => {
  it('E12: uses the lastProjectId pointer when it still exists', async () => {
    const { service } = world({ lastProjectId: 'p_02' })
    await service.create({ directory: '/tmp/proj-a' }) // p_01
    await service.create({ directory: '/tmp/proj-b' }) // p_02
    expect((await service.resolveDefaultProject()).id).toBe('p_02')
  })

  it('falls back to the project bound to the host-level directory (R9)', async () => {
    const { service } = world({ lastProjectId: null, hostRoot: '/tmp/proj-b' })
    await service.create({ directory: '/tmp/proj-b' })
    expect((await service.resolveDefaultProject()).directory).toBe('/tmp/proj-b')
  })

  it('E12: no last project and no matching host project is UNPROCESSABLE_NO_PROJECT', async () => {
    const { service } = world({ lastProjectId: null, hostRoot: null })
    await expect(service.resolveDefaultProject()).rejects.toMatchObject({
      code: 'UNPROCESSABLE_NO_PROJECT',
    })
  })

  it('a dangling lastProjectId falls through to the host directory rule', async () => {
    const { service } = world({ lastProjectId: 'p_gone', hostRoot: '/tmp/proj-b' })
    await service.create({ directory: '/tmp/proj-b' })
    expect((await service.resolveDefaultProject()).directory).toBe('/tmp/proj-b')
  })

  it('setLastProjectId writes the pointer and refuses unknown ids', async () => {
    const { service, holder } = world()
    await service.create({ directory: '/tmp/proj-a' })
    await service.setLastProjectId('p_01')
    expect(holder.current).toBe('p_01')
    await expect(service.setLastProjectId('p_missing')).rejects.toMatchObject({
      code: 'PROJECT_NOT_FOUND',
    })
    expect(holder.current).toBe('p_01')
  })
})

describe('ProjectService.resolveWorkspaceRoot (R4/R10)', () => {
  it('a session with the project frame resolves to the project directory', async () => {
    const { service, store } = world()
    await service.create({ directory: '/tmp/proj-a' })
    await seedLog(store, 's_1', 'p_01')
    expect(await service.resolveWorkspaceRoot('s_1')).toEqual({
      kind: 'project',
      projectId: 'p_01',
      directory: '/tmp/proj-a',
    })
  })

  it('a legacy log without the frame resolves to the host binding (specs/projects E10)', async () => {
    const { service, store } = world()
    await seedLog(store, 's_old', null)
    expect(await service.resolveWorkspaceRoot('s_old')).toEqual({ kind: 'host' })
  })

  it('an unknown session raises SESSION_NOT_FOUND (R10)', async () => {
    const { service, store } = world()
    await seedLog(store, 's_1', 'p_01')
    await expect(service.resolveWorkspaceRoot('s_missing')).rejects.toMatchObject({
      code: 'SESSION_NOT_FOUND',
    })
  })
})
