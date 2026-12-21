/// <reference types="node" />

import { AssistRequestSchema, type AssistEvent, type AssistRequest } from '@infinia/v2-protocol'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'

import { invalidBody } from './helpers.js'

/**
 * The AI 搭建 route (ui-workflow R30〔2026-12-15 补 · 卡 E5a〕):
 * `POST /api/v1/workflows/assist`. The session token is enforced by the
 * global bearer hook like every other `/api/v1` route. The body validates
 * against `AssistRequestSchema` (400 `INVALID_BODY` otherwise) and the
 * answer is a one-shot SSE stream — `event:` is the assist event's `type`,
 * `data:` the whole event — that closes when the generator ends. A client
 * disconnect aborts the injected generator through an `AbortSignal`, so the
 * model call behind it is cancelled. A mid-stream failure rides the stream
 * as the coded `error` event (the existing `{code,message}` shape); the
 * HTTP status is already 200 by then.
 */

/** The route's service seam: one assist turn as a stream of assist events. */
export interface WorkflowAssistRouteDeps {
  assist(request: AssistRequest, signal: AbortSignal): AsyncGenerator<AssistEvent>
}

/** Serializes one assist event as an SSE frame (`event:` = its type). */
export function serializeAssistFrame(event: AssistEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`
}

const STREAM_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache',
  connection: 'keep-alive',
} as const

/** Opens the SSE answer and pumps the generator to its end or a disconnect. */
async function streamAssist(reply: FastifyReply, request: FastifyRequest, body: AssistRequest, deps: WorkflowAssistRouteDeps): Promise<void> {
  reply.hijack()
  const raw = reply.raw
  raw.writeHead(200, { ...STREAM_HEADERS })
  const controller = new AbortController()
  let closing = false
  const onClose = (): void => {
    closing = true
    controller.abort()
    if (!raw.writableEnded) raw.end()
  }
  // A client disconnect closes the SOCKET: for a POST with a body the request
  // message itself emits `close` as soon as the body is consumed (long before
  // the answer streams), so the socket is the reliable signal. `close` on the
  // response covers a torn-down socket (an inject call aborted through its
  // own signal can close either side). Every handler aborts the generator so
  // the model call behind it is cancelled and closes the socket without
  // waiting for the pump to notice; all are idempotent through `closing`.
  request.raw.socket.on('close', onClose)
  raw.on('close', onClose)
  try {
    for await (const event of deps.assist(body, controller.signal)) {
      if (closing || controller.signal.aborted || raw.writableEnded) break
      raw.write(serializeAssistFrame(event))
    }
  } finally {
    request.raw.socket.removeListener('close', onClose)
    raw.removeListener('close', onClose)
    if (!raw.writableEnded) raw.end()
  }
}

export function registerWorkflowAssistRoute(app: FastifyInstance, deps: WorkflowAssistRouteDeps): void {
  app.post('/api/v1/workflows/assist', async (request, reply) => {
    const parsed = AssistRequestSchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    await streamAssist(reply, request, parsed.data, deps)
  })
}
