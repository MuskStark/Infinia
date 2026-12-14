/// <reference types="node" />

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { compose } from './compose.js'
import type { ComposedApp } from './compose.js'

/**
 * specs/projects R8a and R10 through the REAL composition root (card P2):
 * the boot chain ensures a project for the host-level bound directory, the
 * `PUT /workspace` rebind does the same, and the workspace routes resolve
 * their root per `?sessionId=` (project directory vs host binding), with
 * `SESSION_NOT_FOUND` for unknown ids.
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-compose-proj-routes-'))
const encoder = new TextEncoder()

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

interface ProjectItems {
  items: { id: string; name: string; directory: string }[]
}

async function projectsOf(composed: ComposedApp): Promise<ProjectItems['items']> {
  const response = await call(composed, 'GET', '/api/v1/projects')
  expect(response.statusCode).toBe(200)
  return (response.json() as ProjectItems).items
}

describe('specs/projects R8a — the boot chain ensures a project for the host binding (card P2)', () => {
  it('a bound directory gets a project at boot, named after the basename', async () => {
    const hostDir = mkdtempSync(join(root, 'r8a-host-'))
    const composed = composeIsolated({ dataDir: join(root, 'data-r8a-new'), workspace: hostDir })
    try {
      await composed.recovery
      if (composed.workspaceBind !== null) await composed.workspaceBind
      await composed.hostProjectEnsure
      const items = await projectsOf(composed)
      expect(items).toHaveLength(1)
      expect(items[0]?.directory).toBe(hostDir)
      expect(items[0]?.name).toBe(hostDir.split('/').pop())
    } finally {
      composed.close()
    }
  })

  it('an existing project for the bound directory is reused, not duplicated', async () => {
    const hostDir = mkdtempSync(join(root, 'r8a-reuse-'))
    const dataDir = join(root, 'data-r8a-reuse')
    const first = composeIsolated({ dataDir, workspace: hostDir })
    let createdId: string
    try {
      await first.recovery
      if (first.workspaceBind !== null) await first.workspaceBind
      await first.hostProjectEnsure
      const items = await projectsOf(first)
      expect(items).toHaveLength(1)
      createdId = items[0]!.id
    } finally {
      first.close()
    }
    const revived = composeIsolated({ dataDir, workspace: hostDir })
    try {
      await revived.recovery
      if (revived.workspaceBind !== null) await revived.workspaceBind
      await revived.hostProjectEnsure
      const items = await projectsOf(revived)
      expect(items).toHaveLength(1)
      expect(items[0]!.id).toBe(createdId)
    } finally {
      revived.close()
    }
  })

  it('an unreadable bound directory is skipped with a log line, startup still succeeds', async () => {
    // The CLI workspace is validated fail-closed at env level (compose/env),
    // so the skip path is reachable through a binding persisted on an
    // earlier boot whose directory has since been removed — and no project
    // exists for it any more (deleted via R7 in between).
    const doomed = mkdtempSync(join(root, 'r8a-doomed-'))
    const dataDir = join(root, 'data-r8a-doomed')
    const first = composeIsolated({ dataDir, workspace: doomed })
    let projectId: string
    try {
      await first.recovery
      if (first.workspaceBind !== null) await first.workspaceBind
      await first.hostProjectEnsure
      const items = await projectsOf(first)
      expect(items).toHaveLength(1)
      projectId = items[0]!.id
      const deleted = await call(first, 'DELETE', `/api/v1/projects/${projectId}`)
      expect(deleted.statusCode).toBe(204)
    } finally {
      first.close()
    }
    rmSync(doomed, { recursive: true, force: true })
    const revived = composeIsolated({ dataDir })
    try {
      await revived.recovery
      await revived.hostProjectEnsure
      // Startup survived; the dead directory was skipped (no project).
      expect((await call(revived, 'GET', '/api/v1/projects')).statusCode).toBe(200)
      expect(await projectsOf(revived)).toEqual([])
    } finally {
      revived.close()
    }
  })

  it('PUT /workspace rebinding ensures a project for the newly bound directory', async () => {
    const newDir = mkdtempSync(join(root, 'r8a-rebind-'))
    const composed = composeIsolated({ dataDir: join(root, 'data-r8a-rebind') })
    try {
      await composed.recovery
      const bound = await call(composed, 'PUT', '/api/v1/workspace', { rootPath: newDir })
      expect(bound.statusCode).toBe(200)
      const items = await projectsOf(composed)
      expect(items).toHaveLength(1)
      expect(items[0]?.directory).toBe(newDir)
    } finally {
      composed.close()
    }
  })
})

describe('specs/projects R10 — workspace routes resolve the root per ?sessionId= (card P2)', () => {
  it('tree/file/changes/diff/revert use the session project directory; unknown ids answer SESSION_NOT_FOUND', async () => {
    const hostDir = mkdtempSync(join(root, 'r10-host-'))
    const dirA = mkdtempSync(join(root, 'r10-a-'))
    writeFileSync(join(hostDir, 'host-only.txt'), 'at host root\n')
    writeFileSync(join(dirA, 'project-only.txt'), 'in project A\n')

    const composed = composeIsolated({ dataDir: join(root, 'data-r10'), workspace: hostDir })
    try {
      await composed.recovery
      if (composed.workspaceBind !== null) await composed.workspaceBind
      await composed.hostProjectEnsure
      const created = await call(composed, 'POST', '/api/v1/projects', { directory: dirA })
      expect(created.statusCode).toBe(201)
      const projectId = (created.json() as { id: string }).id
      const session = await call(composed, 'POST', '/api/v1/sessions', { projectId })
      const sessionId = (session.json() as { id: string }).id

      // A legacy (project-less) session attached from a raw log row.
      await composed.store.append('s_legacy10', {
        ts: '2026-12-09T08:00:00.000Z',
        sessionId: 's_legacy10',
        turnId: null,
        type: 'session.created',
        payload: { sessionId: 's_legacy10' },
      })
      await composed.sessions.attach('s_legacy10')

      // E11: the tree of the project session lists A's directory.
      const treeA = await call(composed, 'GET', `/api/v1/workspace/tree?sessionId=${sessionId}`)
      expect(treeA.statusCode).toBe(200)
      expect((treeA.json() as { items: { path: string }[] }).items.map((node) => node.path)).toEqual(['project-only.txt'])
      // Without sessionId (and for the legacy session) the host binding rules.
      const treeHost = await call(composed, 'GET', '/api/v1/workspace/tree')
      expect((treeHost.json() as { items: { path: string }[] }).items.map((node) => node.path)).toEqual(['host-only.txt'])
      const treeLegacy = await call(composed, 'GET', `/api/v1/workspace/tree?sessionId=s_legacy10`)
      expect((treeLegacy.json() as { items: { path: string }[] }).items.map((node) => node.path)).toEqual(['host-only.txt'])

      // file: the project session reads A's file; the host view does not see it.
      const fileA = await call(composed, 'GET', `/api/v1/workspace/file?sessionId=${sessionId}&path=project-only.txt`)
      expect(fileA.statusCode).toBe(200)
      expect((fileA.json() as { content: string }).content).toBe('in project A\n')
      const fileHost = await call(composed, 'GET', '/api/v1/workspace/file?path=project-only.txt')
      expect(fileHost.statusCode).toBe(404)
      expect((fileHost.json() as { error: { code: string } }).error.code).toBe('FILE_NOT_FOUND')

      // Seed one tool write for the change list, the diff and the revert:
      // the baseline copy plus the file.changed frame in A's session log.
      await composed.snapshots.save(sessionId, 'call_1', 'project-only.txt', encoder.encode('old text\n'))
      writeFileSync(join(dirA, 'project-only.txt'), 'new text\n')
      await composed.appendSessionEvent({
        ts: new Date().toISOString(),
        sessionId,
        turnId: null,
        type: 'file.changed',
        payload: { path: 'project-only.txt', kind: 'modified', additions: 1, deletions: 1 },
      })

      // changes: scoped to the named session under its project root.
      const changesA = await call(composed, 'GET', `/api/v1/workspace/changes?sessionId=${sessionId}`)
      expect(changesA.statusCode).toBe(200)
      expect(changesA.json()).toEqual({
        items: [{ path: 'project-only.txt', status: 'modified', additions: 1, deletions: 1, baseline: true }],
        nextCursor: null,
      })

      // diff: the same path diffs against A's baseline under A's root.
      const diffA = await call(composed, 'GET', `/api/v1/workspace/diff?sessionId=${sessionId}&path=project-only.txt`)
      expect(diffA.statusCode).toBe(200)
      expect((diffA.json() as { diff: string }).diff).toContain('-old text')
      expect((diffA.json() as { diff: string }).diff).toContain('+new text')

      // revert: rolls A's file back inside A's directory only.
      const reverted = await call(composed, 'POST', `/api/v1/workspace/revert?sessionId=${sessionId}`, {})
      expect(reverted.statusCode).toBe(204)
      expect(readFileSync(join(dirA, 'project-only.txt'), 'utf8')).toBe('old text\n')
      expect(readFileSync(join(hostDir, 'host-only.txt'), 'utf8')).toBe('at host root\n')

      // R10: an unknown session id answers SESSION_NOT_FOUND on every route.
      for (const url of [
        '/api/v1/workspace/tree?sessionId=s_nope',
        '/api/v1/workspace/file?sessionId=s_nope&path=x.txt',
        '/api/v1/workspace/changes?sessionId=s_nope',
        '/api/v1/workspace/diff?sessionId=s_nope&path=x.txt',
      ]) {
        const missing = await call(composed, 'GET', url)
        expect(missing.statusCode).toBe(404)
        expect((missing.json() as { error: { code: string } }).error.code).toBe('SESSION_NOT_FOUND')
      }
      const missingRevert = await call(composed, 'POST', '/api/v1/workspace/revert?sessionId=s_nope', {})
      expect(missingRevert.statusCode).toBe(404)
      expect((missingRevert.json() as { error: { code: string } }).error.code).toBe('SESSION_NOT_FOUND')
    } finally {
      composed.close()
    }
  })
})
