import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { compose } from './compose.js'
import type { ComposedApp } from './compose.js'

/**
 * Workflow host wiring (card R2.8c): the composed app serves the shipped
 * templates, runs workflow runs through the HTTP routes, settles run
 * approvals through `POST /approvals/:id` (the session-miss fallback),
 * persists an allow-always rule into `.infinia/permissions.json`, keeps run
 * ids out of the session list (S-10 R16) and replays run frames on the SSE
 * channel under `sessionId=<runId>`.
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-workflows-'))

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

const ASK_GRAPH = {
  nodes: [
    { id: 'start', type: 'start', inputs: [] },
    { id: 'cmd', type: 'tool', tool: 'run-command', params: { command: 'printf ok > run-ok.txt' } },
  ],
  edges: [{ from: 'start', to: 'cmd' }],
}

function composeWorkflows() {
  const workspace = mkdtempSync(join(root, 'ws-'))
  const composed = compose({
    env: { INFINIA_TOKEN: 't0k3n' },
    dataDir: join(root, `data-${Math.random().toString(36).slice(2, 8)}`),
    workspace,
  })
  return { composed, workspace }
}

function auth(composed: { token: string }): Record<string, string> {
  return { authorization: `Bearer ${composed.token}`, 'content-type': 'application/json' }
}

async function post(composed: ComposedApp, path: string, body: unknown) {
  const res = await composed.app.inject({ method: 'POST', url: `/api/v1${path}`, headers: auth(composed), payload: JSON.stringify(body) })
  return { status: res.statusCode, body: res.json() as Record<string, unknown> }
}

async function get(composed: ComposedApp, path: string) {
  const res = await composed.app.inject({ method: 'GET', url: `/api/v1${path}`, headers: auth(composed) })
  return { status: res.statusCode, body: res.json() as Record<string, unknown> }
}

async function pollRun(composed: ComposedApp, runId: string, status: string, timeoutMs = 8000): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const { body } = await get(composed, `/runs/${runId}`)
    if (body.status === status) return body
    if (Date.now() > deadline) throw new Error(`run ${runId} stuck at ${String(body.status)}, wanted ${status}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

interface SseFrame {
  id: string
  event: string
}

function parseSseFrames(payload: string): SseFrame[] {
  const frames: SseFrame[] = []
  for (const chunk of payload.split('\n\n')) {
    let id = ''
    let event = ''
    for (const line of chunk.split('\n')) {
      if (line.startsWith('id: ')) id = line.slice(4)
      else if (line.startsWith('event: ')) event = line.slice(7)
    }
    if (id !== '' || event !== '') frames.push({ id, event })
  }
  return frames
}

describe('compose — workflow host wiring', () => {
  it('serves the three shipped templates through GET /workflows/templates', async () => {
    const { composed, workspace } = composeWorkflows()
    try {
      const { status, body } = await get(composed, '/workflows/templates')
      expect(status).toBe(200)
      const ids = (body.items as Array<{ id: string }>).map((template) => template.id)
      expect(ids).toEqual(['tpl-summarize-file', 'tpl-route-by-mode', 'tpl-fan-in-digest'])
    } finally {
      composed.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  it('runs a workflow, settles its approval via POST /approvals/:id and persists allow-always', async () => {
    const { composed, workspace } = composeWorkflows()
    try {
      const requested: Array<{ sessionId: string; approvalId: string }> = []
      composed.bus.subscribe((event) => {
        if (event.type === 'approval.requested') {
          requested.push({ sessionId: event.sessionId, approvalId: event.payload.approvalId })
        }
      })

      const created = await post(composed, '/workflows', { name: 'Ask run', graph: ASK_GRAPH })
      expect(created.status).toBe(201)
      const workflowId = String(created.body.id)

      const started = await post(composed, `/workflows/${workflowId}/runs`, { input: {}, sandbox: 'workspace-write' })
      expect(started.status).toBe(202)
      const runId = String(started.body.id)
      expect(started.body).toMatchObject({ status: 'running', trigger: 'manual', sandbox: 'workspace-write' })

      // The ask surfaces as an approval frame keyed by the run id.
      const deadline = Date.now() + 8000
      while (!requested.some((entry) => entry.sessionId === runId) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      const approvalId = requested.find((entry) => entry.sessionId === runId)?.approvalId ?? ''
      expect(approvalId).toMatch(/^a_/)
      expect((await pollRun(composed, runId, 'awaiting-approval')).status).toBe('awaiting-approval')

      // allow-always through the session-miss fallback route.
      const resolved = await post(composed, `/approvals/${encodeURIComponent(approvalId)}`, { decision: 'allow-always' })
      expect(resolved.status).toBe(200)
      expect(resolved.body).toMatchObject({ id: approvalId, sessionId: runId, turnId: null, decision: 'allow-always', by: 'user' })

      const finished = await pollRun(composed, runId, 'completed')
      expect((finished.steps as Array<Record<string, unknown>>)[0]).toMatchObject({ stepId: 'cmd', status: 'completed' })
      expect(existsSync(join(workspace, 'run-ok.txt'))).toBe(true)

      // The rule reached the project file and applies to the second run.
      const rulesFile = JSON.parse(readFileSync(join(workspace, '.infinia', 'permissions.json'), 'utf8')) as {
        version: number
        rules: Array<{ tool: string; match: string; decision: string }>
      }
      expect(rulesFile).toEqual({
        version: 1,
        rules: [{ tool: 'run-command', match: 'printf ok > run-ok.txt', decision: 'allow' }],
      })
      const second = await post(composed, `/workflows/${workflowId}/runs`, { input: {}, sandbox: 'workspace-write' })
      expect(second.status).toBe(202)
      const secondFinished = await pollRun(composed, String(second.body.id), 'completed')
      expect(requested.filter((entry) => entry.sessionId === String(second.body.id))).toEqual([])
      expect((secondFinished.steps as Array<Record<string, unknown>>)[0]).toMatchObject({ stepId: 'cmd', status: 'completed' })

      // Run ids stay out of the session list and the recovery set (S-10 R16).
      const sessions = await get(composed, '/sessions')
      expect((sessions.body.items as Array<{ id: string }>).some((session) => session.id === runId)).toBe(false)
      expect((await composed.recovery).some((state) => state.id === runId)).toBe(false)
    } finally {
      composed.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  it('denying a run approval fails the run PERMISSION_DENIED (E13 over HTTP)', async () => {
    const { composed, workspace } = composeWorkflows()
    try {
      const requested: Array<{ sessionId: string; approvalId: string }> = []
      composed.bus.subscribe((event) => {
        if (event.type === 'approval.requested') {
          requested.push({ sessionId: event.sessionId, approvalId: event.payload.approvalId })
        }
      })
      const created = await post(composed, '/workflows', { name: 'Ask deny', graph: ASK_GRAPH })
      const workflowId = String(created.body.id)
      const started = await post(composed, `/workflows/${workflowId}/runs`, { input: {}, sandbox: 'workspace-write' })
      const runId = String(started.body.id)
      const deadline = Date.now() + 8000
      while (!requested.some((entry) => entry.sessionId === runId) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      const approvalId = requested.find((entry) => entry.sessionId === runId)?.approvalId ?? ''
      expect((await post(composed, `/approvals/${encodeURIComponent(approvalId)}`, { decision: 'deny' })).status).toBe(200)
      const finished = await pollRun(composed, runId, 'failed')
      expect(finished.error).toMatchObject({ code: 'STEP_FAILED' })
      expect(String(finished.error && (finished.error as { message?: string }).message)).toContain('PERMISSION_DENIED')
    } finally {
      composed.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  it('replays run frames on the SSE channel behind sessionId=<runId>', async () => {
    const { composed, workspace } = composeWorkflows()
    try {
      const requested: Array<{ sessionId: string; approvalId: string }> = []
      composed.bus.subscribe((event) => {
        if (event.type === 'approval.requested') {
          requested.push({ sessionId: event.sessionId, approvalId: event.payload.approvalId })
        }
      })
      const created = await post(composed, '/workflows', { name: 'Ask sse', graph: ASK_GRAPH })
      const started = await post(composed, `/workflows/${String(created.body.id)}/runs`, { input: {}, sandbox: 'workspace-write' })
      const runId = String(started.body.id)
      const deadline = Date.now() + 8000
      while (!requested.some((entry) => entry.sessionId === runId) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      await post(composed, `/approvals/${encodeURIComponent(requested[0]?.approvalId ?? '')}`, { decision: 'allow-once' })
      await pollRun(composed, runId, 'completed')

      const controller = new AbortController()
      const pending = composed.app.inject({
        method: 'GET',
        url: `/api/v1/events?sessionId=${runId}`,
        headers: { authorization: `Bearer ${composed.token}`, 'last-event-id': '0' },
        signal: controller.signal,
      })
      for (let i = 0; i < 8; i += 1) await Promise.resolve()
      await new Promise((resolve) => setImmediate(resolve))
      controller.abort()
      const res = await pending
      expect(res.statusCode).toBe(200)
      const events = parseSseFrames(res.payload).map((frame) => frame.event)
      for (const expected of ['run.updated', 'run.step.updated', 'approval.requested', 'approval.resolved']) {
        expect(events).toContain(expected)
      }
    } finally {
      composed.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })
})
