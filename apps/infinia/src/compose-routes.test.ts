import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { compose } from './compose.js'
import type { FastifyInstance } from 'fastify'

/**
 * Route-deps wiring (wiring card): the composed app must serve the S-15
 * session/settings/notifications/workspace/upload groups through the seam
 * adapters, and the R11 default-model fallback must reach the session
 * service's synchronous precheck. No network access.
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-routes-'))
const workspace = join(root, 'workspace')
mkdirSync(workspace, { recursive: true })
writeFileSync(join(workspace, 'note.txt'), 'hello from the workspace\n')

function composeFresh(env: Record<string, string> = {}) {
  return compose({
    env: { INFINIA_TOKEN: 't0k3n', ...env },
    dataDir: join(root, `data-${Math.random().toString(36).slice(2, 8)}`),
    workspace,
  })
}

function auth(composed: { token: string }): Record<string, string> {
  return { authorization: `Bearer ${composed.token}` }
}

/**
 * specs/projects R9 (card P1): a `POST /sessions` without a project resolves
 * through the last-used pointer or the host directory's project — behaviour
 * changed deliberately, so these wiring tests seed a project bound to the
 * test workspace before creating sessions. specs/projects R8a (card P2): the
 * boot chain already ensures a project for the host-level binding — reuse
 * it; create one only when absent.
 */
async function seedWorkspaceProject(composed: {
  app: FastifyInstance
  token: string
  workspaceBind: Promise<unknown> | null
  hostProjectEnsure?: Promise<void>
}): Promise<string> {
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
  if (found !== undefined) return found.id
  const created = await composed.app.inject({
    method: 'POST',
    url: '/api/v1/projects',
    headers: auth(composed),
    payload: { directory: workspace },
  })
  expect(created.statusCode).toBe(201)
  return (created.json() as { id: string }).id
}

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('compose — wired route groups', () => {
  it('serves the background-task routes for a fresh session (card C33, R44/E43)', async () => {
    const composed = composeFresh()
    try {
      await seedWorkspaceProject(composed)
      const created = await composed.app.inject({
        method: 'POST',
        url: '/api/v1/sessions',
        headers: auth(composed),
        payload: {},
      })
      const sessionId = (created.json() as { id: string }).id
      const list = await composed.app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${sessionId}/tasks`,
        headers: auth(composed),
      })
      expect(list.statusCode).toBe(200)
      expect(list.json()).toEqual({ items: [], nextCursor: null })
      const missingTask = await composed.app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${sessionId}/tasks/task_9/output`,
        headers: auth(composed),
      })
      expect(missingTask.statusCode).toBe(404)
      expect(missingTask.json().error.code).toBe('TASK_NOT_FOUND')
      const missingSession = await composed.app.inject({
        method: 'GET',
        url: '/api/v1/sessions/s_missing/tasks',
        headers: auth(composed),
      })
      expect(missingSession.statusCode).toBe(404)
      expect(missingSession.json().error.code).toBe('SESSION_NOT_FOUND')
    } finally {
      composed.close()
    }
  })

  it('creates and lists sessions over HTTP (S-15 E2)', async () => {
    const composed = composeFresh()
    try {
      await seedWorkspaceProject(composed)
      const created = await composed.app.inject({
        method: 'POST',
        url: '/api/v1/sessions',
        headers: auth(composed),
        payload: { title: '周报' },
      })
      expect(created.statusCode).toBe(201)
      const session = created.json()
      expect(session.id).not.toBe('')
      expect(session.model).toBeNull()
      expect(session.sandbox).toBe('workspace-write')
      expect(session.approvalPolicy).toBe('on-request')

      const list = await composed.app.inject({
        method: 'GET',
        url: '/api/v1/sessions',
        headers: auth(composed),
      })
      expect(list.statusCode).toBe(200)
      expect(list.json().items).toHaveLength(1)
    } finally {
      composed.close()
    }
  })

  it('serves settings and notifications (S-14)', async () => {
    const composed = composeFresh()
    try {
      const doc = await composed.app.inject({
        method: 'GET',
        url: '/api/v1/settings',
        headers: auth(composed),
      })
      expect(doc.statusCode).toBe(200)
      expect(doc.json().chat.defaultModelId).toBeNull()
      expect(doc.json().system.dataDir).toBe(composed.dataDir)

      const patched = await composed.app.inject({
        method: 'PATCH',
        url: '/api/v1/settings',
        headers: auth(composed),
        payload: { chat: { defaultModelId: 'gpt-4o' } },
      })
      expect(patched.statusCode).toBe(200)
      expect(patched.json().chat.defaultModelId).toBe('gpt-4o')

      const notifications = await composed.app.inject({
        method: 'GET',
        url: '/api/v1/notifications',
        headers: auth(composed),
      })
      expect(notifications.statusCode).toBe(200)
      expect(notifications.json()).toEqual({ items: [], nextCursor: null })
    } finally {
      composed.close()
    }
  })

  it('serves the workspace tree over the bound root (S-15 R16)', async () => {
    const composed = composeFresh()
    try {
      // The CLI awaits this boot promise; the binding lands asynchronously.
      expect(await composed.workspaceBind).toEqual({ rootPath: workspace, name: 'workspace' })
      const bound = await composed.app.inject({
        method: 'GET',
        url: '/api/v1/workspace',
        headers: auth(composed),
      })
      expect(bound.statusCode).toBe(200)
      expect(bound.json().rootPath).toBe(workspace)

      const tree = await composed.app.inject({
        method: 'GET',
        url: '/api/v1/workspace/tree',
        headers: auth(composed),
      })
      expect(tree.statusCode).toBe(200)
      expect(tree.json().items.map((node: { name: string }) => node.name)).toContain('note.txt')
    } finally {
      composed.close()
    }
  })

  it('saves, reads and deletes uploads (S-15 R28)', async () => {
    const composed = composeFresh()
    try {
      const saved = await composed.app.inject({
        method: 'POST',
        url: '/api/v1/uploads?name=note.txt&mediaType=text/plain',
        headers: { ...auth(composed), 'content-type': 'application/octet-stream' },
        payload: Buffer.from('attached text'),
      })
      expect(saved.statusCode).toBe(201)
      const attachment = saved.json()
      expect(attachment.name).toBe('note.txt')
      expect(attachment.sizeBytes).toBe('attached text'.length)

      const read = await composed.app.inject({
        method: 'GET',
        url: `/api/v1/uploads/${attachment.id as string}`,
        headers: auth(composed),
      })
      expect(read.statusCode).toBe(200)
      expect(read.json().mediaType).toBe('text/plain')

      const removed = await composed.app.inject({
        method: 'DELETE',
        url: `/api/v1/uploads/${attachment.id as string}`,
        headers: auth(composed),
      })
      expect(removed.statusCode).toBe(204)
    } finally {
      composed.close()
    }
  })

  it('rejects an unknown model reference with INVALID_MODEL (S-15 R7)', async () => {
    const composed = composeFresh()
    try {
      const created = await composed.app.inject({
        method: 'POST',
        url: '/api/v1/sessions',
        headers: auth(composed),
        payload: { model: 'no-such-model' },
      })
      expect(created.statusCode).toBe(400)
      expect(created.json().error.code).toBe('INVALID_MODEL')
      expect(created.json().error.details.path).toBe('model')
    } finally {
      composed.close()
    }
  })

  it('answers 404 APPROVAL_NOT_FOUND for an unknown approval id (R12)', async () => {
    const composed = composeFresh()
    try {
      const resolved = await composed.app.inject({
        method: 'POST',
        url: '/api/v1/approvals/a_missing',
        headers: auth(composed),
        payload: { decision: 'allow-once' },
      })
      expect(resolved.statusCode).toBe(404)
      expect(resolved.json().error.code).toBe('APPROVAL_NOT_FOUND')
    } finally {
      composed.close()
    }
  })

  it('serves the question routes over the fold and the question broker (R14/R15)', async () => {
    const composed = composeFresh()
    try {
      const state = await composed.sessions.createSession()
      // A question only exists once a turn's ask-user produced it; for the
      // read path the fold is the source, so seed one asked frame directly.
      await composed.appendSessionEvent({
        ts: new Date().toISOString(),
        sessionId: state.id,
        turnId: 't_1',
        type: 'question.asked',
        payload: {
          id: 'q_1',
          sessionId: state.id,
          turnId: 't_1',
          text: '用哪种布局?',
          choices: [
            { id: 'layout-a', label: 'Layout A' },
            { id: 'layout-b', label: 'Layout B' },
          ],
          cardinality: 'single',
          allowFreeText: false,
        },
      })
      const read = await composed.app.inject({
        method: 'GET',
        url: '/api/v1/questions/q_1',
        headers: auth(composed),
      })
      expect(read.statusCode).toBe(200)
      expect(read.json()).toMatchObject({ id: 'q_1', text: '用哪种布局?', cardinality: 'single' })
      expect(read.json().answer).toBeUndefined()

      const missingRead = await composed.app.inject({
        method: 'GET',
        url: '/api/v1/questions/q_missing',
        headers: auth(composed),
      })
      expect(missingRead.statusCode).toBe(404)
      expect(missingRead.json().error.code).toBe('QUESTION_NOT_FOUND')

      // The broker never asked q_1 (the frame was seeded below it), so the
      // answer path refuses it with the same 404 (real broker wiring).
      const answer = await composed.app.inject({
        method: 'POST',
        url: '/api/v1/questions/q_1',
        headers: auth(composed),
        payload: { choiceIds: ['layout-a'] },
      })
      expect(answer.statusCode).toBe(404)
      expect(answer.json().error.code).toBe('QUESTION_NOT_FOUND')
    } finally {
      composed.close()
    }
  })
})

describe('compose — R11 default model fallback', () => {
  it('resolveModel falls back to the settings default and stays null without one', async () => {
    const composed = composeFresh()
    try {
      const state = await composed.sessions.createSession()
      // No session model, no default: the precheck fails closed.
      expect(composed.sessions.resolveModel(state.id)).toBeNull()
      await expect(composed.sessions.startTurn(state.id, { text: 'hi' })).rejects.toThrow(
        /no model configured/,
      )
      // Seeding the default through the wrapped settings service makes the
      // same session resolvable (session model → chat.defaultModelId).
      await composed.app.inject({
        method: 'PATCH',
        url: '/api/v1/settings',
        headers: auth(composed),
        payload: { chat: { defaultModelId: 'gpt-4o' } },
      })
      const resolved = composed.sessions.resolveModel(state.id)
      expect(resolved?.modelId).toBe('gpt-4o')
      expect(resolved?.contextWindow).toBeGreaterThan(0)
    } finally {
      composed.close()
    }
  })

  it('prefers the session model over the settings default', async () => {
    const composed = composeFresh()
    try {
      const state = await composed.sessions.createSession()
      await composed.sessions.update(state.id, { model: 'claude-sonnet-4' })
      await composed.app.inject({
        method: 'PATCH',
        url: '/api/v1/settings',
        headers: auth(composed),
        payload: { chat: { defaultModelId: 'gpt-4o' } },
      })
      expect(composed.sessions.resolveModel(state.id)?.modelId).toBe('claude-sonnet-4')
    } finally {
      composed.close()
    }
  })

  it('the first-boot seed reaches the precheck through the same holder', async () => {
    const composed = composeFresh({
      INFINIA_PROVIDER_TYPE: 'openai-compatible',
      INFINIA_API_KEY: 'sk-seed',
      INFINIA_MODEL: 'gpt-4o',
      INFINIA_BASE_URL: 'https://proxy.example/v1',
    })
    try {
      const outcome = await composed.providerSeed
      expect(outcome.seeded).toBe(true)
      const state = await composed.sessions.createSession()
      expect(composed.sessions.resolveModel(state.id)?.modelId).toBe('gpt-4o')
    } finally {
      composed.close()
    }
  })
})
