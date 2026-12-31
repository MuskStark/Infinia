// Usage routes (specs/http RULES R41 / R41b / R52): the inclusive-day query
// bounds and the optional price source of 〔2026-12-26 补〕 over injected
// recording doubles — no I/O and no network.
import Fastify from 'fastify'
import { describe, expect, it } from 'vitest'
import type { PriceOf, UsageBreakdown, UsageSummary } from '@infinia/v2-protocol'

import { installErrorHandler } from '../errors.js'
import { registerUsageRoutes, type UsagePricingSource, type UsageRouteDeps } from './usage.js'

const SUMMARY: UsageSummary = {
  days: [],
  models: [],
  runs: { inputTokens: 0, outputTokens: 0, requests: 0 },
}
const BREAKDOWN: UsageBreakdown = { modelDays: [], sessions: [] }
const PRICE_OF: PriceOf = () => ({ kind: 'unpriced' })


type FastifyReturn = ReturnType<typeof Fastify>

function wiring(pricing?: UsagePricingSource): { app: FastifyReturn; calls: string[] } {
  const calls: string[] = []
  const service: UsageRouteDeps = {
    summary: async (query, priceOf) => {
      calls.push(`summary ${JSON.stringify(query)} ${priceOf === undefined ? 'none' : 'priced'}`)
      return { ...SUMMARY, ...(priceOf === undefined ? {} : { unpriced: { inputTokens: 0, outputTokens: 0, requests: 0 } }) }
    },
    breakdown: async (query, priceOf) => {
      calls.push(`breakdown ${JSON.stringify(query)} ${priceOf === undefined ? 'none' : 'priced'}`)
      return BREAKDOWN
    },
  }
  const app = Fastify()
  installErrorHandler(app)
  registerUsageRoutes(app, service, pricing)
  return { app, calls }
}


describe('usage routes (S-15 R41 / R52)', () => {
  it('passes the window bounds and no price lookup when no source is wired', async () => {
    const { app, calls } = wiring()
    const response = await app.inject({ method: 'GET', url: '/api/v1/usage?from=2026-12-01&to=2026-12-02' })
    expect(response.statusCode).toBe(200)
    expect(JSON.parse(response.body)).toEqual(SUMMARY)
    expect(calls).toEqual(['summary {"from":"2026-12-01","to":"2026-12-02"} none'])
    await app.close()
  })

  it('costs every read with a fresh lookup when a source is wired (R52)', async () => {
    let built = 0
    const pricing: UsagePricingSource = {
      priceOf: async () => {
        built += 1
        return PRICE_OF
      },
    }
    const { app, calls } = wiring(pricing)
    const summary = await app.inject({ method: 'GET', url: '/api/v1/usage' })
    const breakdown = await app.inject({ method: 'GET', url: '/api/v1/usage/breakdown?from=2026-12-01' })
    expect(summary.statusCode).toBe(200)
    expect(JSON.parse(summary.body).unpriced).toEqual({ inputTokens: 0, outputTokens: 0, requests: 0 })
    expect(calls).toEqual(['summary {} priced', 'breakdown {"from":"2026-12-01"} priced'])
    expect(built).toBe(2)
    await app.close()
  })

  it('rejects a malformed bound before any read', async () => {
    const { app, calls } = wiring({ priceOf: async () => PRICE_OF })
    const response = await app.inject({ method: 'GET', url: '/api/v1/usage?from=yesterday' })
    expect(response.statusCode).toBe(400)
    expect(JSON.parse(response.body).error).toMatchObject({ code: 'INVALID_QUERY', details: { path: 'from' } })
    expect(calls).toEqual([])
    await app.close()
  })
})
