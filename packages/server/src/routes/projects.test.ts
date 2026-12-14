import { describe, expect, it } from 'vitest'

import type { CreateProjectBody, Project } from '@infinia/v2-protocol'

import { registerProjectRoutes } from './projects.js'
import type { ProjectRoutesDeps } from './projects.js'
import { registerSessionRoutes } from './sessions.js'
import { registerWorkspaceRoutes } from './workspace.js'
import {
  buildTestApp,
  call,
  makeDeps,
  projectFixture,
  sessionState,
  T0,
} from './session-test-support.js'
import type { SessionRoutesDeps } from './helpers.js'

/** The route seam the fake implements (`implements` needs a bare identifier). */
type ProjectFacet = ProjectRoutesDeps

/**
 * specs/projects examples (card P1): E1–E3 creation, E8 rename, E9 delete +
 * cascade, E4's create-with-project route half, E12's default resolution and
 * R10's `GET /workspace?sessionId=` first sentence. The per-service ordering
 * judgement (E14) is unit-tested in the agent; here the route contract is the
 * pass-through shape. The fake mirrors the agent `ProjectService` codes.
 */

const T1 = '2026-12-02T08:00:00.000Z'

/** Plain coded carrier — structurally identical to the agent's ProjectError. */
function codedError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code })
}

/** In-memory `ProjectRoutesDeps` fake with the R1/R2/R6/R7/R9 judgements. */
class FakeProjectService implements ProjectFacet {
  private readonly records = new Map<string, Project>()
  private readonly sessionIdsByProject = new Map<string, string[]>()
  private seq = 0
  readonly removedSessions: string[] = []

  constructor(
    private readonly existingDirectories: Set<string> = new Set(['/tmp/proj-a', '/tmp/proj-b']),
    private readonly onCascadeDelete?: (sessionId: string) => Promise<void>,
  ) {}

  seed(project: Project, sessionIds: readonly string[] = []): void {
    this.records.set(project.id, { ...project })
    this.sessionIdsByProject.set(project.id, [...sessionIds])
  }

  async list(): Promise<Project[]> {
    return [...this.records.values()].map((record) => ({ ...record }))
  }

  async create(body: CreateProjectBody): Promise<Project> {
    const directory = body.directory
    if (!this.existingDirectories.has(directory)) {
      throw codedError('PROJECT_DIRECTORY_INVALID', `no such directory: ${directory}`)
    }
    for (const record of this.records.values()) {
      if (record.directory === directory) {
        throw codedError(
          'PROJECT_DIRECTORY_DUPLICATE',
          `directory '${directory}' already belongs to project '${record.id}'`,
        )
      }
    }
    this.seq += 1
    const project: Project = {
      id: `p_${String(this.seq).padStart(2, '0')}`,
      name: body.name ?? directory.split('/').pop() ?? directory,
      directory,
      createdAt: T0,
      updatedAt: T0,
    }
    this.records.set(project.id, { ...project })
    return { ...project }
  }

  async get(projectId: string): Promise<Project> {
    const record = this.records.get(projectId)
    if (record === undefined) throw codedError('PROJECT_NOT_FOUND', `project '${projectId}' not found`)
    return { ...record }
  }

  async rename(projectId: string, name: string): Promise<Project> {
    const trimmed = name.trim()
    if (trimmed.length < 1 || trimmed.length > 80) {
      throw codedError('INVALID_BODY', 'project name must be 1-80 characters after trimming')
    }
    const record = await this.get(projectId)
    const updated: Project = { ...record, name: trimmed, updatedAt: T1 }
    this.records.set(projectId, updated)
    return { ...updated }
  }

  async remove(projectId: string, options: { deleteSessions: boolean }): Promise<void> {
    await this.get(projectId)
    const sessionIds = this.sessionIdsByProject.get(projectId) ?? []
    if (sessionIds.length > 0 && options.deleteSessions !== true) {
      throw codedError(
        'PROJECT_NOT_EMPTY',
        `project '${projectId}' still owns ${sessionIds.length} session(s)`,
      )
    }
    if (options.deleteSessions === true) {
      for (const sessionId of sessionIds) {
        this.removedSessions.push(sessionId)
        await this.onCascadeDelete?.(sessionId)
      }
    }
    this.records.delete(projectId)
  }
}

interface World {
  service: FakeProjectService
  app: ReturnType<typeof buildTestApp>
  test: ReturnType<typeof makeDeps>
}

/** The projects routes over a fresh fake; sessions/workspace routes optionally. */
function projectWorld(options?: {
  withSessionRoutes?: boolean
  decorate?: (service: FakeProjectService, test: ReturnType<typeof makeDeps>) => void
}): World {
  const test = makeDeps()
  const service = new FakeProjectService(undefined, async (sessionId) => {
    await test.sessions.remove(sessionId)
  })
  options?.decorate?.(service, test)
  // The projects facet rides the shared session deps so POST /sessions and
  // GET /workspace exercise the specs/projects rules end to end.
  const deps: SessionRoutesDeps = { ...test.deps, projects: test.projects.facet() }
  const app = buildTestApp((instance) => {
    registerProjectRoutes(instance, service)
    if (options?.withSessionRoutes === true) registerSessionRoutes(instance, deps)
    registerWorkspaceRoutes(instance, deps)
  })
  return { service, app, test }
}

describe('POST /api/v1/projects (specs/projects E1–E3)', () => {
  it('E1: creates a project for an existing directory, name defaulting to the basename', async () => {
    const { app } = projectWorld()
    const res = await call(app, 'POST', '/api/v1/projects', { directory: '/tmp/proj-a' })
    expect(res.statusCode).toBe(201)
    expect(res.json()).toEqual({
      id: 'p_01',
      name: 'proj-a',
      directory: '/tmp/proj-a',
      createdAt: T0,
      updatedAt: T0,
    })
  })

  it('E2: a missing directory answers PROJECT_DIRECTORY_INVALID', async () => {
    const { app } = projectWorld()
    const res = await call(app, 'POST', '/api/v1/projects', { directory: '/tmp/missing' })
    expect(res.statusCode).toBe(422)
    expect(res.json().error.code).toBe('PROJECT_DIRECTORY_INVALID')
  })

  it('E3: a second project on the same directory answers 409 with the existing id in the message', async () => {
    const { app } = projectWorld()
    await call(app, 'POST', '/api/v1/projects', { directory: '/tmp/proj-a' })
    const res = await call(app, 'POST', '/api/v1/projects', { directory: '/tmp/proj-a' })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('PROJECT_DIRECTORY_DUPLICATE')
    expect(res.json().error.message).toContain('p_01')
  })

  it('rejects an invalid body with 400 INVALID_BODY', async () => {
    const { app } = projectWorld()
    const res = await call(app, 'POST', '/api/v1/projects', { name: 'A' })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_BODY')
  })
})

describe('GET /api/v1/projects (specs/projects R5/E14 shape)', () => {
  it('returns the service-ordered items and no pagination envelope', async () => {
    const { app } = projectWorld({
      decorate: (service) => {
        service.seed(projectFixture('p_b', { name: 'B' }))
        service.seed(projectFixture('p_a', { name: 'A' }))
      },
    })
    const res = await call(app, 'GET', '/api/v1/projects')
    expect(res.statusCode).toBe(200)
    // The route passes the service order straight through (E14 lives in the
    // agent unit tests); the response is the bare `{items}` of the route table.
    expect(res.json()).toEqual({
      items: [
        { id: 'p_b', name: 'B', directory: '/tmp/b', createdAt: T0, updatedAt: T0 },
        { id: 'p_a', name: 'A', directory: '/tmp/a', createdAt: T0, updatedAt: T0 },
      ],
    })
  })
})

describe('GET/PATCH /api/v1/projects/:id (specs/projects E8)', () => {
  it('GET answers the project, 404 PROJECT_NOT_FOUND for an unknown id', async () => {
    const { app } = projectWorld({
      decorate: (service) => service.seed(projectFixture('p_a')),
    })
    const ok = await call(app, 'GET', '/api/v1/projects/p_a')
    expect(ok.statusCode).toBe(200)
    expect((ok.json() as { id: string }).id).toBe('p_a')
    const missing = await call(app, 'GET', '/api/v1/projects/p_missing')
    expect(missing.statusCode).toBe(404)
    expect(missing.json().error.code).toBe('PROJECT_NOT_FOUND')
  })

  it('E8: a blank name is INVALID_BODY; a valid rename lands; directory is INVALID_BODY', async () => {
    const { app } = projectWorld({
      decorate: (service) => service.seed(projectFixture('p_a')),
    })
    const blank = await call(app, 'PATCH', '/api/v1/projects/p_a', { name: '   ' })
    expect(blank.statusCode).toBe(400)
    expect(blank.json().error.code).toBe('INVALID_BODY')

    const renamed = await call(app, 'PATCH', '/api/v1/projects/p_a', { name: '重命名' })
    expect(renamed.statusCode).toBe(200)
    expect((renamed.json() as { name: string }).name).toBe('重命名')

    const directory = await call(app, 'PATCH', '/api/v1/projects/p_a', { directory: '/tmp/other' })
    expect(directory.statusCode).toBe(400)
    // E8 fixes only the code; the strict body schema refuses the field.
    expect(directory.json().error.code).toBe('INVALID_BODY')
  })
})

describe('DELETE /api/v1/projects/:id (specs/projects E9)', () => {
  it('E9: deleting a project with sessions is 409 PROJECT_NOT_EMPTY', async () => {
    const { app, service } = projectWorld()
    await call(app, 'POST', '/api/v1/projects', { directory: '/tmp/proj-a' })
    service.seed(projectFixture('p_01', { name: 'proj-a' }), ['s_1'])
    const res = await call(app, 'DELETE', '/api/v1/projects/p_01')
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('PROJECT_NOT_EMPTY')
  })

  it('E9: deleteSessions=true deletes the sessions and their logs; 204; directory untouched', async () => {
    const { app, service, test } = projectWorld({ withSessionRoutes: true })
    await call(app, 'POST', '/api/v1/projects', { directory: '/tmp/proj-a' })
    service.seed(projectFixture('p_01', { name: 'proj-a', directory: '/tmp/proj-a' }), ['s_1', 's_2'])
    test.sessions.seed(sessionState({ id: 's_1', projectId: 'p_01' }))
    test.sessions.seed(sessionState({ id: 's_2', projectId: 'p_01' }))
    const res = await call(app, 'DELETE', '/api/v1/projects/p_01?deleteSessions=true')
    expect(res.statusCode).toBe(204)
    expect(service.removedSessions).toEqual(['s_1', 's_2'])
    // 对话列表里不再有这些对话; GET /sessions/:id → SESSION_NOT_FOUND (E9).
    const list = await call(app, 'GET', '/api/v1/sessions')
    expect((list.json() as { items: { id: string }[] }).items).toEqual([])
    const gone = await call(app, 'GET', '/api/v1/sessions/s_1')
    expect(gone.statusCode).toBe(404)
    expect(gone.json().error.code).toBe('SESSION_NOT_FOUND')
  })

  it('answers 404 PROJECT_NOT_FOUND for an unknown id and rejects a bad query value', async () => {
    const { app } = projectWorld()
    const missing = await call(app, 'DELETE', '/api/v1/projects/p_missing')
    expect(missing.statusCode).toBe(404)
    expect(missing.json().error.code).toBe('PROJECT_NOT_FOUND')
    const badQuery = await call(app, 'DELETE', '/api/v1/projects/p_missing?deleteSessions=yes')
    expect(badQuery.statusCode).toBe(400)
    expect(badQuery.json().error.code).toBe('INVALID_QUERY')
    expect(badQuery.json().error.details).toEqual({ path: 'deleteSessions' })
  })
})

describe('POST /api/v1/sessions with a project (specs/projects E4/E12)', () => {
  it('E4: creating with projectId returns the session carrying it and records lastProjectId', async () => {
    const { app, test } = projectWorld({ withSessionRoutes: true })
    test.projects.seed(projectFixture('p_a'))
    const res = await call(app, 'POST', '/api/v1/sessions', { projectId: 'p_a' })
    expect(res.statusCode).toBe(201)
    expect((res.json() as { projectId: string }).projectId).toBe('p_a')
    // R9: creating in a project writes the "most recently used" pointer.
    expect(test.projects.lastProjectIdWrites).toEqual(['p_a'])
  })

  it('R3: an explicit unknown projectId answers PROJECT_NOT_FOUND', async () => {
    const { app } = projectWorld({ withSessionRoutes: true })
    const res = await call(app, 'POST', '/api/v1/sessions', { projectId: 'p_missing' })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('PROJECT_NOT_FOUND')
  })

  it('E12: an omitted projectId resolves through the R9 default (lastProjectId = B)', async () => {
    const { app, test } = projectWorld({ withSessionRoutes: true })
    test.projects.seed(projectFixture('p_b', { name: 'B' }))
    test.projects.defaultProjectId = 'p_b'
    const res = await call(app, 'POST', '/api/v1/sessions', {})
    expect(res.statusCode).toBe(201)
    expect((res.json() as { projectId: string }).projectId).toBe('p_b')
    expect(test.projects.lastProjectIdWrites).toEqual(['p_b'])
  })

  it('E12: no default project answers 422 UNPROCESSABLE_NO_PROJECT', async () => {
    const { app } = projectWorld({ withSessionRoutes: true })
    const res = await call(app, 'POST', '/api/v1/sessions', {})
    expect(res.statusCode).toBe(422)
    expect(res.json().error.code).toBe('UNPROCESSABLE_NO_PROJECT')
  })

  it('without the facet wired, creation keeps its pre-projects behaviour', async () => {
    const test = makeDeps()
    const app = buildTestApp((instance) => {
      registerSessionRoutes(instance, test.deps)
    })
    const res = await call(app, 'POST', '/api/v1/sessions', { title: '旧路径' })
    expect(res.statusCode).toBe(201)
    expect((res.json() as { projectId: string | null }).projectId).toBeNull()
  })
})

describe('GET /api/v1/workspace?sessionId= (specs/projects R10 first sentence, E10)', () => {
  it('E10: a legacy session (no project) resolves to the host-level binding', async () => {
    const { app, test } = projectWorld({ withSessionRoutes: true })
    test.sessions.seed(sessionState({ id: 's_old', projectId: null }))
    await test.workspace.bind('/tmp/ws')
    const res = await call(app, 'GET', '/api/v1/workspace?sessionId=s_old')
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ rootPath: '/tmp/ws', name: 'ws' })
  })

  it('R10: a project session resolves to the project directory', async () => {
    const { app, test } = projectWorld({ withSessionRoutes: true })
    test.sessions.seed(sessionState({ id: 's_1', projectId: 'p_a' }))
    test.workspace.sessionRoots.set('s_1', { rootPath: '/tmp/proj-a', name: 'proj-a' })
    const res = await call(app, 'GET', '/api/v1/workspace?sessionId=s_1')
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ rootPath: '/tmp/proj-a', name: 'proj-a' })
  })

  it('R10: without sessionId the host-level binding is returned unchanged', async () => {
    const { app, test } = projectWorld({ withSessionRoutes: true })
    test.sessions.seed(sessionState({ id: 's_1', projectId: 'p_a' }))
    test.workspace.sessionRoots.set('s_1', { rootPath: '/tmp/proj-a', name: 'proj-a' })
    await test.workspace.bind('/tmp/ws')
    const res = await call(app, 'GET', '/api/v1/workspace')
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ rootPath: '/tmp/ws', name: 'ws' })
  })
})
