import { createServer, type Server } from 'node:http'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

import { afterAll, describe, expect, it } from 'vitest'

import { compose } from './compose.js'
import { baseSystemPrompt } from './compose/prompt.js'
import type { FastifyInstance } from 'fastify'

/**
 * Per-turn system prompt injection (宿主接线卡 item 2): every model request
 * must carry system = base prompt + the S-08 R6 skills section + the S-09 R7
 * memory block (memories last), assembled per round over the wired services.
 * A local recording upstream captures the wire bodies — the request is real,
 * only the model is fake.
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-prompt-'))
const workspace = join(root, 'workspace')
mkdirSync(workspace, { recursive: true })

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

interface RecordedCall {
  messages: Array<{ role: string; content: unknown }>
}

/** One OpenAI-compatible upstream that records request bodies. */
async function startRecordingUpstream(): Promise<{ port: number; calls: RecordedCall[]; close(): void }> {
  const calls: RecordedCall[] = []
  const server: Server = createServer((request, response) => {
    if (request.method !== 'POST' || !request.url!.endsWith('/chat/completions')) {
      response.statusCode = 404
      response.end()
      return
    }
    const chunks: Buffer[] = []
    request.on('data', (piece: Buffer) => chunks.push(piece))
    request.on('end', () => {
      calls.push(JSON.parse(Buffer.concat(chunks).toString('utf8')) as RecordedCall)
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      const frame = (delta: unknown, finish?: string): string =>
        `data: ${JSON.stringify({
          id: 'chatcmpl-test',
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta, finish_reason: finish ?? null }],
        })}\n\n`
      response.write(frame({ role: 'assistant' }))
      response.write(frame({ content: 'Done.' }))
      response.write(frame({}, 'stop'))
      response.write('data: [DONE]\n\n')
      response.end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  return { port, calls, close: () => server.close() }
}

function composeFresh(baseUrl: string) {
  return compose({
    env: {
      INFINIA_TOKEN: 't0k3n',
      INFINIA_PROVIDER_TYPE: 'openai-compatible',
      INFINIA_API_KEY: 'sk-test',
      INFINIA_MODEL: 'gpt-4o',
      INFINIA_BASE_URL: baseUrl,
    },
    dataDir: join(root, `data-${randomUUID().slice(0, 8)}`),
    workspace,
  })
}

/** Resolves on the session's `turn.completed` (or rejects after 10 s). */
function waitForTurnCompletion(composed: { bus: { subscribe(handler: (event: { type: string; sessionId: string }) => void): void } }, sessionId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('turn did not complete within 10 s')), 10_000)
    composed.bus.subscribe((event) => {
      if (event.type === 'turn.completed' && event.sessionId === sessionId) {
        clearTimeout(timer)
        resolve()
      }
    })
  })
}

/**
 * specs/projects R9 (card P1): behaviour changed deliberately — a session-less
 * `POST /sessions` needs a resolvable project, so these prompt tests seed one
 * bound to the test workspace before creating sessions. specs/projects R8a
 * (card P2): the boot chain already ensures a project for the host-level
 * binding — reuse it; create one only when absent.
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
    headers: { authorization: `Bearer ${composed.token}` },
  })
  const found = (existing.json() as { items: { id: string; directory: string }[] }).items.find(
    (project) => project.directory === workspace,
  )
  if (found !== undefined) return
  const created = await composed.app.inject({
    method: 'POST',
    url: '/api/v1/projects',
    headers: { authorization: `Bearer ${composed.token}` },
    payload: { directory: workspace },
  })
  expect(created.statusCode).toBe(201)
}

describe('compose — per-turn system prompt injection', () => {
  it('sends base prompt + skills section + memory block as the system message', async () => {
    const upstream = await startRecordingUpstream()
    const composed = composeFresh(`http://127.0.0.1:${upstream.port}/v1`)
    try {
      await seedWorkspaceProject(composed)
      await composed.app.inject({
        method: 'POST',
        url: '/api/v1/memory',
        headers: { authorization: `Bearer ${composed.token}` },
        payload: { text: 'Preferred test runner is vitest.', scope: 'global' },
      })

      const session = await composed.app.inject({
        method: 'POST',
        url: '/api/v1/sessions',
        headers: { authorization: `Bearer ${composed.token}` },
        payload: {},
      })
      const sessionId = session.json().id as string
      const done = waitForTurnCompletion(composed, sessionId)
      await composed.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/messages`,
        headers: { authorization: `Bearer ${composed.token}` },
        payload: { text: 'Say done.' },
      })
      await done

      expect(upstream.calls.length).toBeGreaterThan(0)
      for (const call of upstream.calls) {
        const system = call.messages[0]
        expect(system?.role).toBe('system')
        const text = typeof system?.content === 'string' ? system.content : JSON.stringify(system?.content)
        // The base prompt leads; the S-08 skills section and the S-09 memory
        // block follow (memories last).
        expect(text).toContain(baseSystemPrompt())
        expect(text.indexOf('## Skills')).toBeGreaterThan(0)
        expect(text).toContain('- authoring-mcp-plugins: Step-by-step guide to wrapping an MCP server into an Infinia plugin (.ipk) using the infinia CLI.')
        expect(text).toContain('- infinia-features: Tour of Infinia capabilities: sessions, workspace, permissions, workflows, MCP servers, skills, and memory.')
        expect(text.indexOf('## Memory')).toBeGreaterThan(text.indexOf('## Skills'))
        expect(text).toMatch(/- \[mem_[0-9a-z]{12}\] Preferred test runner is vitest\./)
        // E12: no skill body, display name or source marker leaks into the prompt.
        expect(text).not.toContain('This skill walks through packaging')
        expect(text).not.toContain('A short tour of what Infinia can do')
        expect(text).not.toContain('Authoring MCP plugins\n')
      }
    } finally {
      composed.close()
      upstream.close()
    }
  })

  it('omits the skills section when every skill is disabled', async () => {
    const upstream = await startRecordingUpstream()
    const composed = composeFresh(`http://127.0.0.1:${upstream.port}/v1`)
    try {
      // Every builtin skill (the two S-08 ones and the S-26 computer-use guide).
      for (const id of ['authoring-mcp-plugins', 'computer-use', 'infinia-features']) {
        const patched = await composed.app.inject({
          method: 'PATCH',
          url: `/api/v1/skills/${id}`,
          headers: { authorization: `Bearer ${composed.token}` },
          payload: { enabled: false },
        })
        expect(patched.statusCode).toBe(200)
      }

      await seedWorkspaceProject(composed)
      const session = await composed.app.inject({
        method: 'POST',
        url: '/api/v1/sessions',
        headers: { authorization: `Bearer ${composed.token}` },
        payload: {},
      })
      const sessionId = session.json().id as string
      const done = waitForTurnCompletion(composed, sessionId)
      await composed.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/messages`,
        headers: { authorization: `Bearer ${composed.token}` },
        payload: { text: 'Say done.' },
      })
      await done

      const system = upstream.calls[0]?.messages[0]
      const text = typeof system?.content === 'string' ? system.content : ''
      expect(system?.role).toBe('system')
      expect(text).toContain(baseSystemPrompt())
      expect(text).not.toContain('## Skills')
      expect(text).not.toContain('## Memory')
    } finally {
      composed.close()
      upstream.close()
    }
  })
})
