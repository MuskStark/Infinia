import Fastify from 'fastify'

import { describe, expect, it } from 'vitest'

import type { LogEntry, LogLevel } from '@infinia/v2-protocol'

import { installErrorHandler } from '../errors.js'
import { registerLogsRoutes } from './logs.js'
import type { LogRouteDeps } from './logs.js'

/**
 * S-15 route contract for GET /api/v1/logs (spec S-14 R23–R26, examples
 * E23–E26): the list envelope, query parsing and the INVALID_QUERY errors
 * — through the structural `LogRouteDeps` seam.
 */

function item(message: string, level: LogLevel = 'info'): LogEntry {
  return { ts: '2026-12-03T08:00:00.000Z', level, scope: 'test', message }
}

interface RecordedQuery {
  level?: LogLevel | undefined
  cursor?: string | undefined
  limit?: number | undefined
}

function world(): { queries: RecordedQuery[]; register(): ReturnType<typeof Fastify> } {
  const queries: RecordedQuery[] = []
  const app = Fastify({ logger: false })
  installErrorHandler(app)
  const deps: LogRouteDeps = {
    list: async (query) => {
      queries.push(query)
      return { items: [item('second', 'warn'), item('first')], nextCursor: null }
    },
  }
  registerLogsRoutes(app, deps)
  return { queries, register: () => app }
}

describe('GET /api/v1/logs', () => {
  it('returns the list envelope through the service', async () => {
    const { register } = world()
    const response = await register().inject({ method: 'GET', url: '/api/v1/logs' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({
      items: [
        { ts: '2026-12-03T08:00:00.000Z', level: 'warn', scope: 'test', message: 'second' },
        { ts: '2026-12-03T08:00:00.000Z', level: 'info', scope: 'test', message: 'first' },
      ],
      nextCursor: null,
    })
  })

  it('forwards level/cursor/limit to the service', async () => {
    const { queries, register } = world()
    const app = register()
    await app.inject({ method: 'GET', url: '/api/v1/logs?level=warn&cursor=12&limit=25' })
    expect(queries[0]).toEqual({ level: 'warn', cursor: '12', limit: 25 })
    await app.inject({ method: 'GET', url: '/api/v1/logs?level=&limit=' })
    expect(queries[1]).toEqual({})
  })

  it('E25: a level outside the four enums is 400 INVALID_QUERY at "level"', async () => {
    const { queries, register } = world()
    const response = await register().inject({ method: 'GET', url: '/api/v1/logs?level=fatal' })
    expect(response.statusCode).toBe(400)
    expect(response.json()).toEqual({
      error: {
        code: 'INVALID_QUERY',
        message: expect.any(String),
        details: { path: 'level' },
      },
    })
    expect(queries).toHaveLength(0)
  })

  it('a non-numeric limit is 400 INVALID_QUERY at "limit"', async () => {
    const { queries, register } = world()
    const response = await register().inject({ method: 'GET', url: '/api/v1/logs?limit=soon' })
    expect(response.statusCode).toBe(400)
    expect(response.json().error.code).toBe('INVALID_QUERY')
    expect(response.json().error.details).toEqual({ path: 'limit' })
    expect(queries).toHaveLength(0)
  })
})
