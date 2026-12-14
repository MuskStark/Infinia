import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { compose } from './compose.js'
import type { ComposedApp } from './compose.js'

/**
 * specs/projects integration (card P1): the project routes and the
 * project-scoped session creation through the REAL composition root — E4's
 * restart persistence (rebuild the orchestrator on the same store), E9's
 * real cascade through the session orchestrator, E10's legacy log handling
 * and E12's default resolution (lastProjectId and the host fallback).
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-compose-projects-'))
const webDir = join(root, 'web')
mkdirSync(webDir, { recursive: true })
writeFileSync(join(webDir, 'index.html'), '<!doctype html><html><body>infinia</body></html>')

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

function composeIsolated(options: { dataDir: string; workspace?: string }): ComposedApp {
  return compose({ env: { INFINIA_TOKEN: 't' }, ...options })
}

function call(
  composed: ComposedApp,
  method: 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT',
  url: string,
  payload?: string | object,
) {
  return composed.app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload }),
    headers: { authorization: `Bearer ${composed.token}` },
  })
}

describe('specs/projects through the composition root (card P1)', () => {
  it('E1–E4: create project, create session in it, survive a restart on the same store', async () => {
    const projectDir = mkdtempSync(join(root, 'proj-a-'))
    const dataDir = join(root, 'data-e4')
    // specs/projects R8a (card P2): E1 exercises the API create, so this
    // compose binds no host workspace — the boot ensure would otherwise have
    // created the very project E1 creates (and the POST would be a 409).
    const composed = composeIsolated({ dataDir })
    try {
      // The boot chain settles before any request (binding included).
      await composed.recovery
      if (composed.workspaceBind !== null) await composed.workspaceBind
      // E1: 201 with the basename name and the p_ id.
      const created = await call(composed, 'POST', '/api/v1/projects', { directory: projectDir })
      expect(created.statusCode).toBe(201)
      const project = created.json() as { id: string; name: string; directory: string }
      expect(project.id).toMatch(/^p_/)
      expect(project.name).toBe(projectDir.split('/').pop())
      expect(project.directory).toBe(projectDir)

      // E3: the duplicate answers 409 carrying the existing id.
      const duplicate = await call(composed, 'POST', '/api/v1/projects', { directory: projectDir })
      expect(duplicate.statusCode).toBe(409)
      expect((duplicate.json() as { error: { message: string } }).error.message).toContain(project.id)

      // E4 (first half): the session carries the project id.
      const session = await call(composed, 'POST', '/api/v1/sessions', { projectId: project.id })
      expect(session.statusCode).toBe(201)
      expect((session.json() as { projectId: string }).projectId).toBe(project.id)
      const sessionId = (session.json() as { id: string }).id

      // R9: creating in a project writes the lastProjectId pointer.
      const settings = await call(composed, 'GET', '/api/v1/settings')
      expect((settings.json() as { projects: { lastProjectId: string | null } }).projects.lastProjectId).toBe(project.id)

      // R10 first sentence: the session's effective root is the project directory.
      const workspace = await call(composed, 'GET', `/api/v1/workspace?sessionId=${sessionId}`)
      expect(workspace.statusCode).toBe(200)
      expect(workspace.json()).toEqual({ rootPath: projectDir, name: projectDir.split('/').pop() })

      // E4 (restart half): kill the process and rebuild on the same store.
      composed.close()
      const revived = composeIsolated({ dataDir, workspace: projectDir })
      try {
        await revived.recovery
        if (revived.workspaceBind !== null) await revived.workspaceBind
        const after = await call(revived, 'GET', `/api/v1/sessions/${sessionId}`)
        expect(after.statusCode).toBe(200)
        expect((after.json() as { projectId: string }).projectId).toBe(project.id)
        // The pointer persisted too.
        const revivedSettings = await call(revived, 'GET', '/api/v1/settings')
        expect((revivedSettings.json() as { projects: { lastProjectId: string | null } }).projects.lastProjectId).toBe(project.id)
      } finally {
        revived.close()
      }
    } finally {
      composed.close()
    }
  })

  it('E8/E9: rename, refuse the non-empty delete, cascade with deleteSessions, files untouched', async () => {
    const projectDir = mkdtempSync(join(root, 'proj-b-'))
    const notePath = join(projectDir, 'notes.txt')
    writeFileSync(notePath, 'hello')
    const dataDir = join(root, 'data-e9')
    const composed = composeIsolated({ dataDir, workspace: projectDir })
    try {
      const created = await call(composed, 'POST', '/api/v1/projects', { directory: projectDir })
      const projectId = (created.json() as { id: string }).id

      // E8: the rename lands (real service validation).
      const renamed = await call(composed, 'PATCH', `/api/v1/projects/${projectId}`, { name: '  重命名  ' })
      expect(renamed.statusCode).toBe(200)
      expect((renamed.json() as { name: string }).name).toBe('重命名')
      const blank = await call(composed, 'PATCH', `/api/v1/projects/${projectId}`, { name: '   ' })
      expect(blank.statusCode).toBe(400)
      expect((blank.json() as { error: { code: string } }).error.code).toBe('INVALID_BODY')
      const directory = await call(composed, 'PATCH', `/api/v1/projects/${projectId}`, { directory: '/tmp/other' })
      expect(directory.statusCode).toBe(400)

      // E9: the project owns a session → 409 without the cascade.
      const session = await call(composed, 'POST', '/api/v1/sessions', { projectId })
      const sessionId = (session.json() as { id: string }).id
      const refused = await call(composed, 'DELETE', `/api/v1/projects/${projectId}`)
      expect(refused.statusCode).toBe(409)
      expect((refused.json() as { error: { code: string } }).error.code).toBe('PROJECT_NOT_EMPTY')

      // E9: the cascade deletes the session and its log through the real
      // orchestrator; the directory on disk is never touched.
      const cascaded = await call(composed, 'DELETE', `/api/v1/projects/${projectId}?deleteSessions=true`)
      expect(cascaded.statusCode).toBe(204)
      const gone = await call(composed, 'GET', `/api/v1/sessions/${sessionId}`)
      expect(gone.statusCode).toBe(404)
      expect((gone.json() as { error: { code: string } }).error.code).toBe('SESSION_NOT_FOUND')
      const projects = await call(composed, 'GET', '/api/v1/projects')
      expect((projects.json() as { items: { id: string }[] }).items).toEqual([])
      expect(existsSync(notePath)).toBe(true)
    } finally {
      composed.close()
    }
  })

  it('E12: the host-level fallback resolves a project on the bound directory; none → 422', async () => {
    const projectDir = mkdtempSync(join(root, 'proj-c-'))
    const dataDir = join(root, 'data-e12')
    const composed = composeIsolated({ dataDir, workspace: projectDir })
    try {
      await composed.recovery
      if (composed.workspaceBind !== null) await composed.workspaceBind
      // specs/projects R8a (card P2): the boot ensure has already created the
      // project for the host directory. lastProjectId is null, so the R9
      // fallback must resolve the new session onto exactly that project.
      await composed.hostProjectEnsure
      const items = await call(composed, 'GET', '/api/v1/projects')
      const bootProject = (items.json() as { items: { id: string }[] }).items[0]
      expect(bootProject).toBeDefined()
      const session = await call(composed, 'POST', '/api/v1/sessions', {})
      expect(session.statusCode).toBe(201)
      expect((session.json() as { projectId: string }).projectId).toBe(bootProject!.id)
    } finally {
      composed.close()
    }

    // No host binding and no projects: the R9 default resolution refuses.
    const bare = composeIsolated({ dataDir: join(root, 'data-e12-bare') })
    try {
      const refused = await call(bare, 'POST', '/api/v1/sessions', {})
      expect(refused.statusCode).toBe(422)
      expect((refused.json() as { error: { code: string } }).error.code).toBe('UNPROCESSABLE_NO_PROJECT')
    } finally {
      bare.close()
    }
  })

  it('E10: a legacy log without the frame lists with projectId null and stays host-bound', async () => {
    const wsDir = mkdtempSync(join(root, 'ws-e10-'))
    const dataDir = join(root, 'data-e10')
    const composed = composeIsolated({ dataDir, workspace: wsDir })
    try {
      await composed.recovery
      // Simulate a pre-P1 session: a log whose only frame is session.created.
      await composed.store.append('s_legacy01', {
        ts: '2026-12-01T08:00:00.000Z',
        sessionId: 's_legacy01',
        turnId: null,
        type: 'session.created',
        payload: { sessionId: 's_legacy01' },
      })
    } finally {
      composed.close()
    }
    const revived = composeIsolated({ dataDir, workspace: wsDir })
    try {
      await revived.recovery
      if (revived.workspaceBind !== null) await revived.workspaceBind
      // E10: the list part — projectId null for the legacy session.
      const list = await call(revived, 'GET', '/api/v1/sessions')
      const legacy = (list.json() as { items: { id: string; projectId: string | null }[] }).items.find(
        (session) => session.id === 's_legacy01',
      )
      expect(legacy).toBeDefined()
      expect(legacy?.projectId).toBeNull()
      // R10 first sentence: the legacy session resolves to the host binding.
      const workspace = await call(revived, 'GET', '/api/v1/workspace?sessionId=s_legacy01')
      expect(workspace.statusCode).toBe(200)
      expect(workspace.json()).toEqual({ rootPath: wsDir, name: wsDir.split('/').pop() })
      // R10: an unknown session id answers SESSION_NOT_FOUND.
      const missing = await call(revived, 'GET', '/api/v1/workspace?sessionId=s_nope')
      expect(missing.statusCode).toBe(404)
      expect((missing.json() as { error: { code: string } }).error.code).toBe('SESSION_NOT_FOUND')
    } finally {
      revived.close()
    }
  })
})
