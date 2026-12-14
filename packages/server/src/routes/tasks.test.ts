import Fastify from 'fastify'

import { describe, expect, it } from 'vitest'

import type { BackgroundTask, TaskOutputView } from '@infinia/v2-protocol'

import { installErrorHandler } from '../errors.js'
import { registerTaskRoutes } from './tasks.js'

/**
 * specs/http/RULES.md R44 + E41–E43 (card C33): the background-task list and
 * output-slice routes over the structural `TaskRoutesDeps` seam.
 */

function record(taskId: string, overrides: Partial<BackgroundTask> = {}): BackgroundTask {
  return {
    taskId,
    sessionId: 's_1',
    toolCallId: 'c_1',
    command: 'npm run build',
    status: 'running',
    startedAt: '2026-12-02T08:00:00.000Z',
    outputPath: '/data/tasks/s_1/task_1.log',
    summary: 'running npm run build',
    ...overrides,
  }
}

function view(overrides: Partial<TaskOutputView> = {}): TaskOutputView {
  return { ...record('task_1'), totalBytes: 3, offset: 0, text: 'hi\n', truncated: false, ...overrides }
}

function world(options?: { missingSession?: boolean; empty?: boolean }) {
  const calls: Array<{ sessionId: string; taskId?: string; offset?: number; limit?: number }> = []
  const app = Fastify({ logger: false })
  installErrorHandler(app)
  registerTaskRoutes(app, {
    sessions: {
      get: (sessionId) => {
        if (options?.missingSession === true || sessionId === 's_missing') {
          throw Object.assign(new Error(`session '${sessionId}' not found`), { code: 'SESSION_NOT_FOUND' })
        }
      },
    },
    tasks: {
      list: (sessionId) => {
        calls.push({ sessionId })
        if (options?.empty === true) return []
        return [record('task_2'), record('task_1', { status: 'completed', exitCode: 0, endedAt: '2026-12-02T08:00:09.000Z' })]
      },
      output: async (sessionId, taskId, offset, limit) => {
        calls.push({ sessionId, taskId, ...(offset === undefined ? {} : { offset }), ...(limit === undefined ? {} : { limit }) })
        if (taskId === 'task_9') {
          throw Object.assign(new Error(`no task 'task_9'`), { code: 'TASK_NOT_FOUND' })
        }
        const completed = { status: 'completed' as const, exitCode: 0, endedAt: '2026-12-02T08:00:09.000Z' }
        return offset === 1 && limit === 1
          ? view({ ...completed, offset: 1, text: 'i', truncated: true })
          : view(completed)
      },
      // R45 (card W3): the kill goes through the same registry the task-stop
      // tool uses; the fake mirrors `TaskRegistry.stop`'s idempotence.
      stop: (sessionId, taskId) => {
        calls.push({ sessionId, taskId })
        if (taskId === 'task_9') {
          throw Object.assign(new Error(`no task 'task_9'`), { code: 'TASK_NOT_FOUND' })
        }
        if (taskId === 'task_1') {
          // Already finished: idempotent, the record is returned unchanged.
          return record('task_1', { status: 'completed', exitCode: 0, endedAt: '2026-12-02T08:00:09.000Z' })
        }
        return record(taskId, { status: 'cancelled', endedAt: '2026-12-02T08:00:05.000Z', summary: 'stopped npm run build' })
      },
    },
  })
  return { calls, app }
}

describe('background-task routes (specs/http R44, card C33)', () => {
  it('GET …/tasks returns the list envelope, newest first (E41)', async () => {
    const { app } = world()
    const response = await app.inject({ method: 'GET', url: '/api/v1/sessions/s_1/tasks' })
    expect(response.statusCode).toBe(200)
    const body = response.json() as { items: BackgroundTask[]; nextCursor: unknown }
    expect(body.items.map((item) => item.taskId)).toEqual(['task_2', 'task_1'])
    expect(body.nextCursor).toBeNull()
  })

  it('GET …/tasks/:taskId/output returns the slice (E41) and forwards the window', async () => {
    const { calls, app } = world()
    const plain = await app.inject({ method: 'GET', url: '/api/v1/sessions/s_1/tasks/task_1/output' })
    expect(plain.statusCode).toBe(200)
    expect(plain.json()).toMatchObject({ taskId: 'task_1', status: 'completed', text: 'hi\n', totalBytes: 3 })
    const windowed = await app.inject({ method: 'GET', url: '/api/v1/sessions/s_1/tasks/task_1/output?offset=1&limit=1' })
    expect(windowed.statusCode).toBe(200)
    expect(windowed.json()).toMatchObject({ offset: 1, text: 'i', truncated: true })
    expect(calls[1]).toEqual({ sessionId: 's_1', taskId: 'task_1', offset: 1, limit: 1 })
  })

  it('malformed window parameters are 400 INVALID_QUERY (E42)', async () => {
    const { app } = world()
    const negative = await app.inject({ method: 'GET', url: '/api/v1/sessions/s_1/tasks/task_1/output?offset=-1' })
    expect(negative.statusCode).toBe(400)
    expect(negative.json().error).toMatchObject({ code: 'INVALID_QUERY', details: { path: 'offset' } })
    const badLimit = await app.inject({ method: 'GET', url: '/api/v1/sessions/s_1/tasks/task_1/output?limit=abc' })
    expect(badLimit.statusCode).toBe(400)
    expect(badLimit.json().error).toMatchObject({ code: 'INVALID_QUERY', details: { path: 'limit' } })
  })

  it('an unknown session is 404 SESSION_NOT_FOUND and an unknown task 404 TASK_NOT_FOUND (E42)', async () => {
    const { app } = world()
    const missingSession = await app.inject({ method: 'GET', url: '/api/v1/sessions/s_missing/tasks' })
    expect(missingSession.statusCode).toBe(404)
    expect(missingSession.json().error.code).toBe('SESSION_NOT_FOUND')
    const missingTask = await app.inject({ method: 'GET', url: '/api/v1/sessions/s_1/tasks/task_9/output' })
    expect(missingTask.statusCode).toBe(404)
    expect(missingTask.json().error.code).toBe('TASK_NOT_FOUND')
  })

  it('an empty registry still answers 200 with an empty list (E43)', async () => {
    const { app } = world({ empty: true })
    const response = await app.inject({ method: 'GET', url: '/api/v1/sessions/s_1/tasks' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ items: [], nextCursor: null })
  })

  it('POST …/tasks/:taskId/stop answers 202 with the cancelled record (E44)', async () => {
    const { calls, app } = world()
    const response = await app.inject({ method: 'POST', url: '/api/v1/sessions/s_1/tasks/task_2/stop' })
    expect(response.statusCode).toBe(202)
    expect(response.json()).toMatchObject({ taskId: 'task_2', status: 'cancelled', summary: 'stopped npm run build' })
    expect(calls.at(-1)).toEqual({ sessionId: 's_1', taskId: 'task_2' })
  })

  it('stopping a finished task is idempotent: 202 with the unchanged record (E45)', async () => {
    const { app } = world()
    const first = await app.inject({ method: 'POST', url: '/api/v1/sessions/s_1/tasks/task_1/stop' })
    expect(first.statusCode).toBe(202)
    expect(first.json()).toMatchObject({ taskId: 'task_1', status: 'completed', exitCode: 0, endedAt: '2026-12-02T08:00:09.000Z' })
    const second = await app.inject({ method: 'POST', url: '/api/v1/sessions/s_1/tasks/task_1/stop' })
    expect(second.statusCode).toBe(202)
    expect(second.json()).toEqual(first.json())
  })

  it('stopping an unknown task is 404 TASK_NOT_FOUND and an unknown session 404 SESSION_NOT_FOUND (E46)', async () => {
    const { app } = world()
    const missingTask = await app.inject({ method: 'POST', url: '/api/v1/sessions/s_1/tasks/task_9/stop' })
    expect(missingTask.statusCode).toBe(404)
    expect(missingTask.json().error.code).toBe('TASK_NOT_FOUND')
    const missingSession = await app.inject({ method: 'POST', url: '/api/v1/sessions/s_missing/tasks/task_1/stop' })
    expect(missingSession.statusCode).toBe(404)
    expect(missingSession.json().error.code).toBe('SESSION_NOT_FOUND')
  })
})
