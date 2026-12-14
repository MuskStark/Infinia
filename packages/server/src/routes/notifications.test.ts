import Fastify from 'fastify'

import { describe, expect, it } from 'vitest'

import type { Notification } from '@infinia/v2-protocol'

import { installErrorHandler } from '../errors.js'
import { registerNotificationsRoutes } from './notifications.js'

/**
 * S-15 route contract for the notification domain (spec S-14 E10–E15): list
 * query parsing and read-marking, through the structural
 * `NotificationRouteDeps` seam.
 */

function item(id: string, readAt?: string): Notification {
  return readAt === undefined
    ? { id, level: 'info', title: `note ${id}`, createdAt: '2026-12-03T08:00:00.000Z' }
    : { id, level: 'info', title: `note ${id}`, createdAt: '2026-12-03T08:00:00.000Z', readAt }
}

interface RecordedQuery {
  unread?: boolean | undefined
  cursor?: string | undefined
  limit?: number | undefined
}

interface RecordedRead {
  body: { ids?: string[] | undefined }
}

function world(): {
  queries: RecordedQuery[]
  reads: RecordedRead[]
  register(): ReturnType<typeof Fastify>
} {
  const queries: RecordedQuery[] = []
  const reads: RecordedRead[] = []
  const app = Fastify({ logger: false })
  installErrorHandler(app)
  registerNotificationsRoutes(app, {
    list: async (query) => {
      queries.push(query)
      return { items: [item('n_2'), item('n_1', '2026-12-03T09:00:00.000Z')], nextCursor: null }
    },
    markRead: async (body) => {
      reads.push({ body })
    },
  })
  return { queries, reads, register: () => app }
}

describe('notification routes', () => {
  it('GET /api/v1/notifications returns the page envelope', async () => {
    const { register } = world()
    const response = await register().inject({ method: 'GET', url: '/api/v1/notifications' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({
      items: [
        { id: 'n_2', level: 'info', title: 'note n_2', createdAt: '2026-12-03T08:00:00.000Z' },
        {
          id: 'n_1',
          level: 'info',
          title: 'note n_1',
          createdAt: '2026-12-03T08:00:00.000Z',
          readAt: '2026-12-03T09:00:00.000Z',
        },
      ],
      nextCursor: null,
    })
  })

  it('GET forwards parsed unread/cursor/limit and ignores invalid values', async () => {
    const { queries, register } = world()
    const app = register()
    await app.inject({ method: 'GET', url: '/api/v1/notifications?unread=true&cursor=abc&limit=200' })
    await app.inject({ method: 'GET', url: '/api/v1/notifications?unread=nope&limit=abc' })
    expect(queries[0]).toEqual({ unread: true, cursor: 'abc', limit: 200 })
    expect(queries[1]).toEqual({})
  })

  it('POST /notifications/read marks the given ids with 204', async () => {
    const { reads, register } = world()
    const response = await register().inject({
      method: 'POST',
      url: '/api/v1/notifications/read',
      payload: { ids: ['n_1'] },
    })
    expect(response.statusCode).toBe(204)
    expect(response.body).toBe('')
    expect(reads[0]?.body).toEqual({ ids: ['n_1'] })
  })

  it('POST /notifications/read with an empty object marks everything (R26)', async () => {
    const { reads, register } = world()
    const response = await register().inject({
      method: 'POST',
      url: '/api/v1/notifications/read',
      payload: {},
    })
    expect(response.statusCode).toBe(204)
    expect(reads[0]?.body).toEqual({})
  })

  it('E15: a non-array ids value is 400 INVALID_BODY with details.path', async () => {
    const { reads, register } = world()
    const response = await register().inject({
      method: 'POST',
      url: '/api/v1/notifications/read',
      payload: { ids: 'n_1' },
    })
    expect(response.statusCode).toBe(400)
    expect(response.json()).toEqual({
      error: {
        code: 'INVALID_BODY',
        message: 'notification read body has an invalid field',
        details: { path: 'ids' },
      },
    })
    expect(reads).toHaveLength(0)
  })

  it('E15b: an unknown body key is 400 INVALID_BODY', async () => {
    const { reads, register } = world()
    const response = await register().inject({
      method: 'POST',
      url: '/api/v1/notifications/read',
      payload: { extra: true },
    })
    expect(response.statusCode).toBe(400)
    expect(response.json().error.code).toBe('INVALID_BODY')
    expect(reads).toHaveLength(0)
  })
})
