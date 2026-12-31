import type { PriceOf, UsageBreakdown, UsageSummary } from '@infinia/v2-protocol'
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
  /**
   * S-15 R52〔2026-12-26 补〕: the read accepts an optional price lookup —
   * the agent's `UsageService.summary(query, priceOf)` lays the current
   * prices over the folded tokens (cost rows + the unpriced count).
   */
  summary(query: { from?: string | undefined; to?: string | undefined }, priceOf?: PriceOf): Promise<UsageSummary>
  /** S-15 R41b: the analysis breakdown over the same window (same `priceOf`). */
  breakdown(query: { from?: string | undefined; to?: string | undefined }, priceOf?: PriceOf): Promise<UsageBreakdown>
}

/** S-15 R52: builds the current price lookup (the composition root reads the providers). */
export interface UsagePricingSource {
  /** Resolves the price of every model as of now; one call per usage read. */
  priceOf(): Promise<PriceOf>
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

export function registerUsageRoutes(app: FastifyInstance, service: UsageRouteDeps, pricing?: UsagePricingSource): void {
  const handler = (read: (query: { from?: string | undefined; to?: string | undefined }, priceOf: PriceOf | undefined) => Promise<unknown>) => async (request: FastifyRequest) => {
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
    const bounds = {
      ...(from === undefined ? {} : { from }),
      ...(to === undefined ? {} : { to }),
    }
    // S-15 R52: no pricing source (an unwired host) keeps the tokens-only
    // response byte for byte; with one, every read is costed at its own time.
    const priceOf = pricing === undefined ? undefined : await pricing.priceOf()
    return read(bounds, priceOf)
  }
  app.get('/api/v1/usage', handler((query, priceOf) => service.summary(query, priceOf)))
  // S-15 R41b〔2026-12-13 补〕: the same window split by day × model and by
  // session — the analysis and 本地智能体观测 cards.
  app.get('/api/v1/usage/breakdown', handler((query, priceOf) => service.breakdown(query, priceOf)))
}
