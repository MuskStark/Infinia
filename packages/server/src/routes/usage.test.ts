import Fastify from 'fastify'

import { describe, expect, it } from 'vitest'

import type { UsageSummary } from '@infinia/v2-protocol'

import { installErrorHandler } from '../errors.js'
import { registerUsageRoutes } from './usage.js'
import type { UsageRouteDeps } from './usage.js'

/**
 * S-15 route contract for GET /api/v1/usage (〔2026-12-03 补〕): the summary
 * envelope, the inclusive day-bound query parsing and the INVALID_QUERY
 * errors — through the structural `UsageRouteDeps` seam.
 */

const SUMMARY: UsageSummary = {
  days: [{ date: '2026-12-01', inputTokens: 210, outputTokens: 45, turns: 2, requests: 3 }],
  models: [{ modelId: 'm-alpha', inputTokens: 210, outputTokens: 45, requests: 3 }],
  runs: { inputTokens: 0, outputTokens: 0, requests: 0 },
}

interface RecordedQuery {
  from?: string | undefined
  to?: string | undefined
}

function world(): { queries: RecordedQuery[]; register(): ReturnType<typeof Fastify> } {
  const queries: RecordedQuery[] = []
  const app = Fastify({ logger: false })
  installErrorHandler(app)
  const deps: UsageRouteDeps = {
    summary: async (query) => {
      queries.push(query)
      return SUMMARY
    },
    breakdown: async (query) => {
      queries.push(query)
      return { modelDays: [], sessions: [] }
    },
  }
  registerUsageRoutes(app, deps)
  return { queries, register: () => app }
}

describe('GET /api/v1/usage', () => {
  it('returns the usage summary through the service', async () => {
    const { register } = world()
    const response = await register().inject({ method: 'GET', url: '/api/v1/usage' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual(SUMMARY)
  })

  it('forwards the window bounds to the service', async () => {
    const { queries, register } = world()
    const app = register()
    await app.inject({ method: 'GET', url: '/api/v1/usage?from=2026-12-01&to=2026-12-07' })
    expect(queries[0]).toEqual({ from: '2026-12-01', to: '2026-12-07' })
    await app.inject({ method: 'GET', url: '/api/v1/usage?from=&to=' })
    expect(queries[1]).toEqual({})
  })

  it('a malformed bound is 400 INVALID_QUERY at that parameter', async () => {
    const { queries, register } = world()
    const app = register()
    const badFrom = await app.inject({ method: 'GET', url: '/api/v1/usage?from=2026/12/01' })
    expect(badFrom.statusCode).toBe(400)
    expect(badFrom.json().error.code).toBe('INVALID_QUERY')
    expect(badFrom.json().error.details).toEqual({ path: 'from' })
    const badTo = await app.inject({ method: 'GET', url: '/api/v1/usage?to=soon' })
    expect(badTo.statusCode).toBe(400)
    expect(badTo.json().error.details).toEqual({ path: 'to' })
    expect(queries).toHaveLength(0)
  })

  it('GET /api/v1/usage/breakdown forwards the same validated window (S-15 R41b)', async () => {
    const { queries, register } = world()
    const ok = await register().inject({ method: 'GET', url: '/api/v1/usage/breakdown?from=2026-12-01&to=2026-12-07' })
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toEqual({ modelDays: [], sessions: [] })
    expect(queries).toEqual([{ from: '2026-12-01', to: '2026-12-07' }])
    const bad = await register().inject({ method: 'GET', url: '/api/v1/usage/breakdown?from=yesterday' })
    expect(bad.statusCode).toBe(400)
    expect(bad.json().error.code).toBe('INVALID_QUERY')
  })
})
