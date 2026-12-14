import { LogLevels, type LogEntry, type LogLevel } from '@infinia/v2-protocol'
import type { FastifyInstance } from 'fastify'

import { ApiError } from '../errors.js'

/**
 * Log routes (S-15 路由表「系统」`GET /api/v1/logs` 行; spec S-14 rules
 * R21, R23–R26, examples E23–E26). The service arrives through this
 * structural interface — the composition root passes the agent's
 * `LogService`. Unlike the other list routes, this row carries the
 * `INVALID_QUERY` error code (S-14 R24, added to the S-15 table by card
 * R2.11b): an unknown `level` value or a non-numeric `limit` is 400 with
 * `details.path` at the offending parameter; the range clamp stays in the
 * service (S-15 R5) and `cursor` is opaque.
 */

/** One list page (S-15 R3): newest first, opaque cursor, `null` = head. */
export interface LogPage {
  items: LogEntry[]
  nextCursor: string | null
}

/** What the log domain needs from the service (S-14 接口 table). */
export interface LogRouteDeps {
  list(query: {
    level?: LogLevel | undefined
    cursor?: string | undefined
    limit?: number | undefined
  }): Promise<LogPage>
}

interface QueryShape {
  level?: string | string[]
  cursor?: string | string[]
  limit?: string | string[]
}

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

function invalidQuery(message: string, path: string): ApiError {
  return new ApiError({ code: 'INVALID_QUERY', message, details: { path } })
}

export function registerLogsRoutes(app: FastifyInstance, service: LogRouteDeps): void {
  app.get('/api/v1/logs', async (request) => {
    const query = request.query as QueryShape
    const rawLevel = firstValue(query.level)
    let level: LogLevel | undefined
    if (rawLevel !== undefined && rawLevel !== '') {
      if (!LogLevels.includes(rawLevel as LogLevel)) {
        // E25: `level` outside debug/info/warn/error → 400 INVALID_QUERY.
        throw invalidQuery(`'level' must be one of ${LogLevels.join(', ')}`, 'level')
      }
      level = rawLevel as LogLevel
    }
    const rawLimit = firstValue(query.limit)
    let limit: number | undefined
    if (rawLimit !== undefined && rawLimit !== '') {
      const value = Number(rawLimit)
      if (!Number.isFinite(value)) {
        throw invalidQuery("'limit' must be a number", 'limit')
      }
      limit = value
    }
    const cursor = firstValue(query.cursor)
    return service.list({
      ...(level === undefined ? {} : { level }),
      ...(cursor === undefined || cursor === '' ? {} : { cursor }),
      ...(limit === undefined ? {} : { limit }),
    })
  })
}
