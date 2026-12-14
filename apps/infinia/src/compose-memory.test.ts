import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { compose } from './compose.js'
import type { FastifyInstance } from 'fastify'

/**
 * Memory wiring and the delete cascade (宿主接线卡 items 1/3, specs/memory/
 * SPEC.md): POST/GET /api/v1/memory over the wired `MemoryService`, and
 * `DELETE /api/v1/sessions/:id` must cascade — session-scope entries vanish
 * (S-09 R9/E11) and the session's rollback snapshots are cleared (S-15 R32).
 * Project and global entries survive the delete.
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-memory-'))
const workspace = join(root, 'workspace')
mkdirSync(workspace, { recursive: true })

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

function composeFresh() {
  return compose({
    env: { INFINIA_TOKEN: 't0k3n' },
    dataDir: join(root, `data-${Math.random().toString(36).slice(2, 8)}`),
    workspace,
  })
}

function auth(composed: { token: string }): Record<string, string> {
  return { authorization: `Bearer ${composed.token}` }
}

/**
 * specs/projects R9 (card P1): behaviour changed deliberately — a session-less
 * `POST /sessions` needs a resolvable project, so the cascade test seeds one
 * bound to the test workspace first. specs/projects R8a (card P2): the boot
 * chain already ensures a project for the host-level binding — reuse it;
 * create one only when absent.
 */
async function seedWorkspaceProject(composed: {
  app: FastifyInstance
  token: string
  workspaceBind: Promise<unknown> | null
  hostProjectEnsure?: Promise<void>
}): Promise<void> {
  if (composed.workspaceBind !== null) await composed.workspaceBind
  await composed.hostProjectEnsure
  const existing = await composed.app.inject({
    method: 'GET',
    url: '/api/v1/projects',
    headers: auth(composed),
  })
  const found = (existing.json() as { items: { id: string; directory: string }[] }).items.find(
    (project) => project.directory === workspace,
  )
  if (found !== undefined) return
  const created = await composed.app.inject({
    method: 'POST',
    url: '/api/v1/projects',
    headers: auth(composed),
    payload: { directory: workspace },
  })
  expect(created.statusCode).toBe(201)
}

describe('compose — memory wiring (S-09)', () => {
  it('creates a project memory and reads it back through GET (E6 happy path)', async () => {
    const composed = composeFresh()
    try {
      expect(await composed.workspaceBind).not.toBeNull()
      const created = await composed.app.inject({
        method: 'POST',
        url: '/api/v1/memory',
        headers: auth(composed),
        payload: { text: 'Deploy uses pnpm, not npm', scope: 'project' },
      })
      expect(created.statusCode).toBe(201)
      const entry = created.json()
      expect(entry.id).toMatch(/^mem_[0-9a-z]{12}$/)
      expect(entry.scope).toBe('project')
      expect(entry.workspaceRoot).toBe(workspace)

      const list = await composed.app.inject({
        method: 'GET',
        url: '/api/v1/memory?scope=project',
        headers: auth(composed),
      })
      expect(list.statusCode).toBe(200)
      const items = list.json().items as Array<{ id: string; text: string }>
      expect(items.some((item) => item.id === entry.id && item.text === 'Deploy uses pnpm, not npm')).toBe(true)
    } finally {
      composed.close()
    }
  })

  it('deleting a session cascades its session memories and snapshots away (R9/E11)', async () => {
    const composed = composeFresh()
    try {
      await seedWorkspaceProject(composed)
      const session = await composed.app.inject({
        method: 'POST',
        url: '/api/v1/sessions',
        headers: auth(composed),
        payload: { title: 'cascade me' },
      })
      const sessionId = session.json().id as string

      const seeded = await composed.app.inject({
        method: 'POST',
        url: '/api/v1/memory',
        headers: auth(composed),
        payload: { text: 'session-only note', scope: 'session', sessionId },
      })
      expect(seeded.statusCode).toBe(201)

      // A rollback snapshot of that session must also disappear with it.
      await composed.snapshots.save(sessionId, 'call_1', 'note.txt', new TextEncoder().encode('draft'))
      expect(await composed.snapshots.list(sessionId)).toHaveLength(1)

      const survivor = await composed.app.inject({
        method: 'POST',
        url: '/api/v1/memory',
        headers: auth(composed),
        payload: { text: 'project note', scope: 'project' },
      })
      expect(survivor.statusCode).toBe(201)

      const removed = await composed.app.inject({
        method: 'DELETE',
        url: `/api/v1/sessions/${sessionId}`,
        headers: auth(composed),
      })
      expect(removed.statusCode).toBe(204)

      const after = await composed.app.inject({
        method: 'GET',
        url: `/api/v1/memory?scope=session&sessionId=${encodeURIComponent(sessionId)}`,
        headers: auth(composed),
      })
      expect(after.statusCode).toBe(200)
      expect(after.json().items).toEqual([])

      // The project entry survives; the snapshots are cleared.
      const kept = await composed.app.inject({
        method: 'GET',
        url: '/api/v1/memory?scope=project',
        headers: auth(composed),
      })
      expect(kept.json().items.map((item: { text: string }) => item.text)).toEqual(['project note'])
      expect(await composed.snapshots.list(sessionId)).toEqual([])
    } finally {
      composed.close()
    }
  })
})
