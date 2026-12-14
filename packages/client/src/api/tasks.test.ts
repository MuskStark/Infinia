import { describe, expect, it } from 'vitest'

import { createApi } from './index.js'
import { apiContext, jsonResponse } from './test-support.js'

// specs/http R44 (card C33): the client's background-task reads — request
// shapes and schema-validated bodies over the injected fetch.

const TASK_RECORD = {
  taskId: 'task_1',
  sessionId: 's_1',
  toolCallId: 'c_1',
  command: 'npm run build',
  status: 'completed',
  exitCode: 0,
  startedAt: '2026-12-02T08:00:00.000Z',
  endedAt: '2026-12-02T08:00:09.000Z',
  outputPath: '/data/tasks/s_1/task_1.log',
  summary: 'ran npm run build (exit 0)',
}

describe('tasks api (specs/http R44, card C33)', () => {
  it('GET /sessions/:id/tasks returns the validated list envelope (E41)', async () => {
    const { ctx, requests } = apiContext(() => jsonResponse(200, { items: [TASK_RECORD], nextCursor: null }))
    const api = createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token })
    const list = await api.tasks.listTasks('s_1')
    expect(requests[0]?.url.toString()).toBe('http://127.0.0.1:8787/api/v1/sessions/s_1/tasks')
    expect(list.items).toHaveLength(1)
    expect(list.items[0]?.taskId).toBe('task_1')
    expect(list.nextCursor).toBeNull()
  })

  it('GET …/tasks/:taskId/output forwards the window only when given (E41/E42)', async () => {
    const view = { ...TASK_RECORD, totalBytes: 3, offset: 0, text: 'hi\n', truncated: false }
    const { ctx, requests } = apiContext(() => jsonResponse(200, view))
    const api = createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token })
    await api.tasks.getTaskOutput('s_1', 'task_1')
    expect(requests[0]?.url.toString()).toBe('http://127.0.0.1:8787/api/v1/sessions/s_1/tasks/task_1/output')
    await api.tasks.getTaskOutput('s_1', 'task_1', { offset: 20, limit: 800 })
    expect(requests[1]?.url.searchParams.get('offset')).toBe('20')
    expect(requests[1]?.url.searchParams.get('limit')).toBe('800')
  })

  it('stopTask posts …/tasks/:taskId/stop and returns the validated record (R45/E44)', async () => {
    const { ctx, requests } = apiContext(() =>
      jsonResponse(202, { ...TASK_RECORD, status: 'cancelled', endedAt: '2026-12-02T08:00:05.000Z', summary: 'stopped npm run build' }),
    )
    const api = createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token })
    const stopped = await api.tasks.stopTask('s_1', 'task_1')
    expect(requests[0]?.url.toString()).toBe('http://127.0.0.1:8787/api/v1/sessions/s_1/tasks/task_1/stop')
    expect(requests[0]?.method).toBe('POST')
    expect(stopped.status).toBe('cancelled')
    expect(stopped.summary).toBe('stopped npm run build')
  })

  it('stopTask surfaces the coded 404 TASK_NOT_FOUND envelope (R45/E46)', async () => {
    const { ctx } = apiContext(() =>
      jsonResponse(404, { error: { code: 'TASK_NOT_FOUND', message: "no background task 'task_9' in this session" } }),
    )
    const api = createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token })
    await expect(api.tasks.stopTask('s_1', 'task_9')).rejects.toMatchObject({ code: 'TASK_NOT_FOUND', status: 404 })
  })
})
