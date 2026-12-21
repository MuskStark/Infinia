/// <reference types="node" />
import Fastify from 'fastify'

import { describe, expect, it } from 'vitest'

import { addBearerAuth } from '../auth.js'
import { installErrorHandler } from '../errors.js'
import { registerWorkflowAssistRoute } from './workflow-assist.js'
import type { WorkflowAssistRouteDeps } from './workflow-assist.js'
import type { AssistEvent, AssistRequest } from '@infinia/v2-protocol'

/**
 * The AI 搭建 route contract (ui-workflow R30〔2026-12-15 补 · 卡 E5a〕):
 * bearer-token enforced like every `/api/v1` route, the body validated
 * against `AssistRequestSchema` (400 `INVALID_BODY` on violations, e.g. an
 * oversized message) and a 200 `text/event-stream` answer whose frames are
 * the assist events; the injected generator receives an abort signal.
 */

const TOKEN = 't0k3n'

const REQUEST: AssistRequest = {
  message: '加一个抓取节点',
  history: [],
  canvas: {
    name: '周报生成',
    graph: {
      nodes: [
        { id: 'start', type: 'start', inputs: [{ id: 'topic', type: 'string', label: '主题', required: true }] },
      ],
      edges: [],
    },
  },
}

const SCRIPTED: AssistEvent[] = [
  { type: 'assist.delta', text: '好的' },
  { type: 'assist.tool', id: 'c1', name: 'inspect_current_flow', state: 'calling' },
  { type: 'assist.tool', id: 'c1', name: 'inspect_current_flow', state: 'done', detail: 'canvas returned' },
  {
    type: 'assist.applied',
    summary: '新增抓取节点',
    changedNodeIds: ['read'],
    receipt: { addedNodes: 1, removedNodes: 0, updatedNodes: 0, addedEdges: 1, removedEdges: 0 },
    graph: {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'read', type: 'tool', tool: 'read-source', params: { path: 'a.txt' } },
      ],
      edges: [{ from: 'start', to: 'read' }],
    },
  },
  { type: 'assist.done' },
]

/** A deps object that plays `events` and records the abort signal. */
function depsWith(events: AssistEvent[]): { deps: WorkflowAssistRouteDeps; signals: AbortSignal[] } {
  const signals: AbortSignal[] = []
  return {
    signals,
    deps: {
      async *assist(request, signal) {
        expect(request).toEqual(REQUEST)
        signals.push(signal)
        for (const event of events) yield event
      },
    },
  }
}

function appWith(deps: WorkflowAssistRouteDeps): ReturnType<typeof Fastify> {
  const app = Fastify({ logger: false })
  installErrorHandler(app)
  addBearerAuth(app, TOKEN)
  registerWorkflowAssistRoute(app, deps)
  return app
}

/** Splits an SSE payload into its `event:`/`data:` pairs. */
function framesOf(payload: string): Array<{ event: string; data: unknown }> {
  return payload
    .split('\n\n')
    .filter((block) => block !== '')
    .map((block) => {
      const lines = block.split('\n')
      const event = lines.find((line) => line.startsWith('event: '))?.slice('event: '.length) ?? ''
      const data = lines.find((line) => line.startsWith('data: '))?.slice('data: '.length) ?? ''
      return { event, data: JSON.parse(data) as unknown }
    })
}

describe('POST /api/v1/workflows/assist (ui-workflow R30)', () => {
  it('answers 401 UNAUTHORIZED without the session token', async () => {
    const { deps } = depsWith([])
    const app = appWith(deps)
    const res = await app.inject({ method: 'POST', url: '/api/v1/workflows/assist', payload: REQUEST })
    expect(res.statusCode).toBe(401)
    expect(res.json()).toMatchObject({ error: { code: 'UNAUTHORIZED' } })
  })

  it('answers 200 text/event-stream with the assist events as frames', async () => {
    const { deps, signals } = depsWith(SCRIPTED)
    const app = appWith(deps)
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/workflows/assist',
      payload: REQUEST,
      headers: { authorization: `Bearer ${TOKEN}` },
    })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('text/event-stream')
    const frames = framesOf(res.payload)
    expect(frames.map((frame) => frame.event)).toEqual(SCRIPTED.map((event) => event.type))
    expect(frames.map((frame) => frame.data)).toEqual(SCRIPTED)
    expect(signals).toHaveLength(1)
    expect(signals[0]?.aborted).toBe(false)
  })

  it('answers 400 INVALID_BODY for a message over 8 000 characters', async () => {
    const { deps } = depsWith([])
    const app = appWith(deps)
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/workflows/assist',
      payload: { ...REQUEST, message: 'a'.repeat(8001) },
      headers: { authorization: `Bearer ${TOKEN}` },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toMatchObject({ error: { code: 'INVALID_BODY' } })
  })

  it('passes the optional model through to deps.assist untouched', async () => {
    const seen: AssistRequest[] = []
    const signals: AbortSignal[] = []
    const deps: WorkflowAssistRouteDeps = {
      async *assist(request, signal) {
        signals.push(signal)
        seen.push(request)
        yield { type: 'assist.done' }
      },
    }
    const app = appWith(deps)
    const headers = { authorization: `Bearer ${TOKEN}` }
    const withModel = await app.inject({
      method: 'POST',
      url: '/api/v1/workflows/assist',
      payload: { ...REQUEST, model: 'm_picked' },
      headers,
    })
    expect(withModel.statusCode).toBe(200)
    const without = await app.inject({ method: 'POST', url: '/api/v1/workflows/assist', payload: REQUEST, headers })
    expect(without.statusCode).toBe(200)
    expect(seen[0]?.model).toBe('m_picked')
    expect(seen[1]?.model).toBeUndefined()
  })

  // A real loopback listener: a genuine client disconnect is what must fire
  // the route's teardown (under `inject` the aborted signal does not surface
  // as `close` on either raw side for a POST with a body).
  it('aborts the generator and closes the stream when the client disconnects', async () => {
    const signals: AbortSignal[] = []
    const seen: AssistRequest[] = []
    let releaseReady: (() => void) | undefined
    const ready = new Promise<void>((resolve) => {
      releaseReady = resolve
    })
    const deps: WorkflowAssistRouteDeps = {
      // No in-generator assertions: a throw here would close the hijacked
      // stream silently; the recorded request is asserted below instead.
      async *assist(request, signal) {
        seen.push(request)
        signals.push(signal)
        // The route only reaches the generator after the body parsed and the
        // stream opened.
        releaseReady?.()
        yield { type: 'assist.delta', text: '先说一半' }
        // Stand-in for the model call: it ends only when the abort arrives —
        // settled immediately when the signal already fired.
        await new Promise<void>((resolve) => {
          if (signal.aborted) {
            resolve()
            return
          }
          signal.addEventListener('abort', () => resolve(), { once: true })
        })
        yield { type: 'assist.done' }
      },
    }
    const app = appWith(deps)
    await app.listen({ port: 0, host: '127.0.0.1' })
    const port = (app.server.address() as { port: number }).port
    const controller = new AbortController()
    try {
      const response = await fetch(`http://127.0.0.1:${String(port)}/api/v1/workflows/assist`, {
        method: 'POST',
        headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify(REQUEST),
        signal: controller.signal,
      })
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toContain('text/event-stream')
      const reader = response.body?.getReader()
      if (reader === undefined) throw new Error('assist response has no body')
      const first = await reader.read()
      expect(first.done).toBe(false)
      expect(new TextDecoder().decode(first.value)).toContain('先说一半')
      controller.abort()
      // Give the server side a moment to observe the closed socket.
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 200)
      })
      expect(signals[0]?.aborted).toBe(true)
      expect(seen[0]).toEqual(REQUEST)
      await reader.cancel().catch(() => undefined)
    } finally {
      await app.close()
    }
  })
})
