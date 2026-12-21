import { describe, expect, it } from 'vitest'

import { createApi } from './index.js'
import { apiContext, envelopeError, jsonResponse, textResponse } from './test-support.js'

// Session routes with the S-15 examples: E2 create, E4 patch, E7/E9 messages,
// E11 drop, E5 escalation error. The plumbing-level cases (401, abort,
// pagination, non-JSON bodies) live in client.test.ts.

const E2_SESSION = {
  id: 's_01',
  title: '周报',
  model: null,
  sandbox: 'workspace-write',
  approvalPolicy: 'on-request',
  pinned: false,
  archived: false,
  status: 'idle',
  createdAt: '2026-12-01T08:00:00Z',
  updatedAt: '2026-12-01T08:00:00Z',
  // specs/projects R3 (card P1): legacy fixtures carry no project.
  projectId: null,
}

function withApi(
  handler: Parameters<typeof apiContext>[0],
): ReturnType<typeof apiContext> & { api: ReturnType<typeof createApi> } {
  const { ctx, requests } = apiContext(handler)
  return {
    ctx,
    requests,
    api: createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token }),
  }
}

describe('sessions api', () => {
  it('creates a session with the E2 body and returns the full resource', async () => {
    const { api, requests } = withApi(() => jsonResponse(201, E2_SESSION))
    const session = await api.sessions.createSession({ title: '周报' })
    expect(session.id).toBe('s_01')
    expect(session.model).toBeNull()
    expect(requests[0]!.method).toBe('POST')
    expect(requests[0]!.url.pathname).toBe('/api/v1/sessions')
    expect(requests[0]!.headers.authorization).toBe('Bearer t0k3n')
    expect(requests[0]!.headers['content-type']).toBe('application/json')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({ title: '周报' })
  })

  it('gets a session and reports SESSION_NOT_FOUND as ApiError (E17)', async () => {
    const { api } = withApi((request) =>
      request.url.pathname.endsWith('/sessions/s_missing')
        ? envelopeError(404, 'SESSION_NOT_FOUND', 'no such session')
        : jsonResponse(200, E2_SESSION),
    )
    const session = await api.sessions.getSession('s_01')
    expect(session.sandbox).toBe('workspace-write')
    const failure = await api.sessions.getSession('s_missing').catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(Error)
    if (failure instanceof Error && 'code' in failure) {
      expect((failure as { code: string }).code).toBe('SESSION_NOT_FOUND')
    }
  })

  it('surfaces reasoningEffort on the resource and sends it on update (S-04 R23)', async () => {
    const { api, requests } = withApi(() => jsonResponse(200, { ...E2_SESSION, reasoningEffort: 'low' }))
    const session = await api.sessions.updateSession('s_01', { reasoningEffort: 'low' })
    expect(session.reasoningEffort).toBe('low')
    expect(requests[0]!.method).toBe('PATCH')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({ reasoningEffort: 'low' })
  })

  it('treats a reasoningEffort outside the S-06 R20 enum as a schema violation (S-04 R23)', async () => {
    const { api } = withApi(() => jsonResponse(200, { ...E2_SESSION, reasoningEffort: 'extreme' }))
    const failure = await api.sessions.getSession('s_01').catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(Error)
    if (failure instanceof Error && 'code' in failure) {
      expect((failure as { code: string }).code).not.toBe('SESSION_NOT_FOUND')
    }
  })

  it('patches a session (E4) and surfaces the E5 escalation error with details.path', async () => {
    const { api } = withApi((request) => {
      const body = JSON.parse(request.bodyText ?? '{}') as { sandbox?: string }
      return body.sandbox === 'full-access'
        ? envelopeError(403, 'FORBIDDEN_SANDBOX_ESCALATION', 'confirm required', {
            path: 'confirm',
          })
        : jsonResponse(200, { ...E2_SESSION, title: '新标题', pinned: true })
    })
    const patched = await api.sessions.updateSession('s_1', { title: '新标题', pinned: true })
    expect(patched.title).toBe('新标题')
    expect(patched.pinned).toBe(true)

    await expect(
      api.sessions.updateSession('s_1', { sandbox: 'full-access' }),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN_SANDBOX_ESCALATION' })
  })

  it('sends a message when idle (E7, 201) and queues with mode (E9, 202)', async () => {
    const { api } = withApi((request) => {
      const body = JSON.parse(request.bodyText!) as { mode?: string }
      return jsonResponse(body.mode === 'queue' ? 202 : 201, {
        id: 't_9',
        sessionId: 's_1',
        status: body.mode === 'queue' ? 'queued' : 'running',
        ...(body.mode === 'queue' ? { queuePosition: 1 } : {}),
      })
    })
    const running = await api.sessions.sendMessage('s_1', { text: '你好' })
    expect(running.status).toBe('running')
    const queued = await api.sessions.sendMessage('s_1', { text: '排队项', mode: 'queue' })
    expect(queued.status).toBe('queued')
    expect(queued.queuePosition).toBe(1)
  })

  it('rejects a busy-session send without mode as SESSION_BUSY (E8)', async () => {
    const { api } = withApi(() => envelopeError(409, 'SESSION_BUSY', 'a turn is active'))
    await expect(api.sessions.sendMessage('s_1', { text: '再来' })).rejects.toMatchObject({
      status: 409,
      code: 'SESSION_BUSY',
    })
  })

  it('edits and resends: POSTs the text to …/messages/:turnId/edit and parses the Turn (S-15 E26, 201)', async () => {
    const { api, requests } = withApi(() =>
      jsonResponse(201, { id: 't_new', sessionId: 's_1', status: 'running' }),
    )
    const turn = await api.sessions.editAndResend('s_1', 't_3', { text: '改成这样' })
    expect(turn).toEqual({ id: 't_new', sessionId: 's_1', status: 'running' })
    expect(requests).toHaveLength(1)
    expect(requests[0]!.method).toBe('POST')
    expect(requests[0]!.url.pathname).toBe('/api/v1/sessions/s_1/messages/t_3/edit')
    expect(requests[0]!.headers.authorization).toBe('Bearer t0k3n')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({ text: '改成这样' })
  })

  it('regenerates: POSTs an empty body to …/messages/:turnId/regenerate and parses the Turn (specs/http R43)', async () => {
    const { api, requests } = withApi(() =>
      jsonResponse(201, { id: 't_new', sessionId: 's_1', status: 'running' }),
    )
    const turn = await api.sessions.regenerateTurn('s_1', 't_3')
    expect(turn).toEqual({ id: 't_new', sessionId: 's_1', status: 'running' })
    const call = requests.find((r) => r.url.pathname === '/api/v1/sessions/s_1/messages/t_3/regenerate')
    expect(call).toBeDefined()
    expect(call!.method).toBe('POST')
    // The transport omits an empty body; the route treats a missing body as {}.
    expect(call!.bodyText === null || call!.bodyText === '{}').toBe(true)
  })

  it('surfaces the regenerate-route errors: busy 409 and unknown turn 404', async () => {
    const { api } = withApi((request) => {
      if (request.url.pathname.endsWith('/t_busy/regenerate')) {
        return envelopeError(409, 'SESSION_BUSY', 'session has an active turn')
      }
      return envelopeError(404, 'TURN_NOT_FOUND', "turn 't_x' does not exist in session 's_1'")
    })
    await expect(api.sessions.regenerateTurn('s_1', 't_busy')).rejects.toMatchObject({
      status: 409,
      code: 'SESSION_BUSY',
    })
    await expect(api.sessions.regenerateTurn('s_1', 't_x')).rejects.toMatchObject({
      status: 404,
      code: 'TURN_NOT_FOUND',
    })
  })

  it('surfaces the edit-route errors: unknown turn 404 TURN_NOT_FOUND and empty text 400', async () => {
    const { api } = withApi((request) => {
      const body = JSON.parse(request.bodyText ?? '{}') as { text?: string }
      if (body.text === '') {
        return envelopeError(400, 'INVALID_PARAMS', 'text must be a non-empty string (R31)')
      }
      return envelopeError(404, 'TURN_NOT_FOUND', "turn 't_x' does not exist in session 's_1' (R31)")
    })
    await expect(api.sessions.editAndResend('s_1', 't_x', { text: '改' })).rejects.toMatchObject({
      status: 404,
      code: 'TURN_NOT_FOUND',
    })
    await expect(api.sessions.editAndResend('s_1', 't_x', { text: '' })).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_PARAMS',
    })
  })

  it('edits, steers and drops queued turns and clears the session (E11, 204 voids)', async () => {
    const { api, requests } = withApi((request) =>
      request.method === 'PATCH'
        ? jsonResponse(200, {
            id: 't_9',
            sessionId: 's_1',
            status: 'queued',
            queuePosition: 1,
          })
        : new Response(null, { status: 204 }),
    )
    const edited = await api.sessions.updateQueuedTurn('s_1', 't_9', { text: '改文本' })
    expect(edited.queuePosition).toBe(1)
    await api.sessions.steerQueuedTurn('s_1', 't_9')
    await api.sessions.dropQueuedTurn('s_1', 't_9')
    await api.sessions.clearSession('s_1')
    expect(requests.map((request) => request.url.pathname)).toEqual([
      '/api/v1/sessions/s_1/queue/t_9',
      '/api/v1/sessions/s_1/queue/t_9/steer',
      '/api/v1/sessions/s_1/queue/t_9',
      '/api/v1/sessions/s_1/clear',
    ])
    expect(requests.map((request) => request.method)).toEqual([
      'PATCH',
      'POST',
      'DELETE',
      'POST',
    ])
  })

  it('cancels the active turn with POST …/cancel and a 204 (E22, R30)', async () => {
    const { api, requests } = withApi(() => new Response(null, { status: 204 }))
    await expect(api.sessions.cancelTurn('s_1')).resolves.toBeUndefined()
    expect(requests[0]!.method).toBe('POST')
    expect(requests[0]!.url.pathname).toBe('/api/v1/sessions/s_1/cancel')
  })

  it('rejects cancelling an idle session with UNPROCESSABLE_SESSION_IDLE (E23)', async () => {
    const { api } = withApi(() => envelopeError(422, 'UNPROCESSABLE_SESSION_IDLE', 'nothing to cancel'))
    await expect(api.sessions.cancelTurn('s_1')).rejects.toMatchObject({
      status: 422,
      code: 'UNPROCESSABLE_SESSION_IDLE',
    })
  })

  it('returns the markdown export as text (R19)', async () => {
    const { api } = withApi(() => textResponse(200, '# 会话日志\n', 'text/markdown'))
    const markdown = await api.sessions.exportSession('s_1')
    expect(markdown).toBe('# 会话日志\n')
  })

  it('deletes a session with 204 and voids silently', async () => {
    const { api } = withApi(() => new Response(null, { status: 204 }))
    await expect(api.sessions.deleteSession('s_1')).resolves.toBeUndefined()
  })

  it('lists sessions with the pinned-first payload of E3', async () => {
    const { api } = withApi(() =>
      jsonResponse(200, { items: [E2_SESSION], nextCursor: 'cur_2' }),
    )
    const list = await api.sessions.listSessions({ limit: 2 })
    expect(list.items).toHaveLength(1)
    expect(list.nextCursor).toBe('cur_2')
  })

  it('creates a session inside a project (specs/projects E4, card P3)', async () => {
    const { api, requests } = withApi(() =>
      jsonResponse(201, { ...E2_SESSION, projectId: 'p_a' }),
    )
    const session = await api.sessions.createSession({ projectId: 'p_a' })
    expect(session.projectId).toBe('p_a')
    expect(requests[0]!.method).toBe('POST')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({ projectId: 'p_a' })
  })

  it('sends the R166 attachments with the edit body (specs/http R31, card W-A)', async () => {
    const { api, requests } = withApi(() =>
      jsonResponse(201, { id: 't_new', sessionId: 's_1', status: 'running' }),
    )
    const turn = await api.sessions.editAndResend('s_1', 't_3', {
      text: '再看这张图',
      attachments: ['at_1', 'at_2'],
    })
    expect(turn).toEqual({ id: 't_new', sessionId: 's_1', status: 'running' })
    expect(requests[0]!.method).toBe('POST')
    expect(requests[0]!.url.pathname).toBe('/api/v1/sessions/s_1/messages/t_3/edit')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({
      text: '再看这张图',
      attachments: ['at_1', 'at_2'],
    })
  })

  it('asks for a suggestion: POSTs no body to …/suggest and parses {text, modelId} (specs/http R47)', async () => {
    const { api, requests } = withApi(() => jsonResponse(200, { text: '接着说说部署', modelId: 'm-q' }))
    const suggestion = await api.sessions.suggest('s_1')
    expect(suggestion).toEqual({ text: '接着说说部署', modelId: 'm-q' })
    expect(requests).toHaveLength(1)
    expect(requests[0]!.method).toBe('POST')
    expect(requests[0]!.url.pathname).toBe('/api/v1/sessions/s_1/suggest')
    expect(requests[0]!.headers.authorization).toBe('Bearer t0k3n')
    expect(requests[0]!.bodyText === null || requests[0]!.bodyText === '{}').toBe(true)
  })

  it('surfaces the suggest-route errors: busy 409 and no-model 422', async () => {
    const { api } = withApi((request) =>
      request.url.pathname.endsWith('/s_1/suggest')
        ? envelopeError(409, 'SESSION_BUSY', 'session has an active turn')
        : envelopeError(422, 'UNPROCESSABLE_NO_MODEL', 'no model is configured for suggestions'),
    )
    await expect(api.sessions.suggest('s_1')).rejects.toMatchObject({ status: 409, code: 'SESSION_BUSY' })
    await expect(api.sessions.suggest('s_missing')).rejects.toMatchObject({
      status: 422,
      code: 'UNPROCESSABLE_NO_MODEL',
    })
  })

  it('fetches the preview: GETs …/preview and parses the nullable texts (specs/http R48)', async () => {
    const { api, requests } = withApi(() =>
      jsonResponse(200, { firstUserText: '帮我写一个脚本 注意换行', lastAssistantText: null }),
    )
    const preview = await api.sessions.preview('s_1')
    expect(preview).toEqual({ firstUserText: '帮我写一个脚本 注意换行', lastAssistantText: null })
    expect(requests).toHaveLength(1)
    expect(requests[0]!.method).toBe('GET')
    expect(requests[0]!.url.pathname).toBe('/api/v1/sessions/s_1/preview')
    const missing = withApi(() => envelopeError(404, 'SESSION_NOT_FOUND', 'no such session'))
    await expect(missing.api.sessions.preview('s_x')).rejects.toMatchObject({
      status: 404,
      code: 'SESSION_NOT_FOUND',
    })
  })
})
