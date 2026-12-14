import type { UsageBreakdown, UsageSummary } from '@infinia/v2-protocol'
import type { FastifyInstance, FastifyRequest } from 'fastify'

import { ApiError } from '../errors.js'

/**
 * Usage route (S-15 路由表「系统」`GET /api/v1/usage`,〔2026-12-03 补〕):
 * the per-day / per-model token aggregation folded from the session logs.
 * The service arrives through this structural interface — the composition
 * root passes the agent's `UsageService`. Query bounds are inclusive UTC
 * days (`YYYY-MM-DD`); a malformed bound is 400 `INVALID_QUERY` with
 * `details.path` at the offending parameter, mirroring the logs route.
 */

/** What the usage domain needs from the service. */
export interface UsageRouteDeps {
  summary(query: { from?: string | undefined; to?: string | undefined }): Promise<UsageSummary>  /** S-15 R41b: the analysis breakdown over the same window. */
  breakdown(query: { from?: string | undefined; to?: string | undefined }): Promise<UsageBreakdown>
}

interface QueryShape {
  from?: string | string[]
  to?: string | string[]
}

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

function invalidQuery(name: 'from' | 'to'): ApiError {
  return new ApiError({
    code: 'INVALID_QUERY',
    message: `'${name}' must be a YYYY-MM-DD date`,
    details: { path: name },
  })
}

export function registerUsageRoutes(app: FastifyInstance, service: UsageRouteDeps): void {
  const handler = (read: (query: { from?: string | undefined; to?: string | undefined }) => Promise<unknown>) => async (request: FastifyRequest) => {
    const query = request.query as QueryShape
    const rawFrom = firstValue(query.from)
    const rawTo = firstValue(query.to)
    let from: string | undefined
    let to: string | undefined
    if (rawFrom !== undefined && rawFrom !== '') {
      if (!DAY_PATTERN.test(rawFrom)) throw invalidQuery('from')
      from = rawFrom
    }
    if (rawTo !== undefined && rawTo !== '') {
      if (!DAY_PATTERN.test(rawTo)) throw invalidQuery('to')
      to = rawTo
    }
    return read({
      ...(from === undefined ? {} : { from }),
      ...(to === undefined ? {} : { to }),
    })
  }
  app.get('/api/v1/usage', handler((query) => service.summary(query)))
  // S-15 R41b〔2026-12-13 补〕: the same window split by day × model and by
  // session — the analysis and 本地智能体观测 cards.
  app.get('/api/v1/usage/breakdown', handler((query) => service.breakdown(query)))
}
