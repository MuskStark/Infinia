import { createHmac } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { HealthSchema } from '@infinia/v2-protocol'

import { createApp } from './index.js'

/**
 * Launch proof on the bearer-exempt health route (specs/http RULES R54,
 * 〔2026-12-30 补 · 安全审查〕): when the process is started with a desktop
 * launch nonce, `GET /api/v1/health` answers its 200 with
 * `launchProof = HMAC-SHA256(key = launch token, message = nonce)` in
 * lowercase hex — and never with the nonce or the token itself. Without a
 * nonce (plain CLI `serve`) the response shape is exactly as before.
 */

const TOKEN = 'a'.repeat(64)
const NONCE = 'b'.repeat(32)
/** Fixed vector pinning the derivation for BOTH sides (server + desktop). */
const FIXED_VECTOR = '4341328b8e678b5af19dcc11a0c596c9878b0dba66677a35853f9e571c719c0d'

function expectedProof(token: string, nonce: string): string {
  return createHmac('sha256', token).update(nonce).digest('hex')
}

async function healthBody(token: string, nonce?: string): Promise<{ statusCode: number; body: Record<string, unknown> }> {
  const app = createApp({
    token,
    replay: async () => [],
    subscribe: () => () => {},
    ...(nonce === undefined ? {} : { launchNonce: nonce }),
  })
  const res = await app.inject({ method: 'GET', url: '/api/v1/health' })
  return { statusCode: res.statusCode, body: res.json() as Record<string, unknown> }
}

describe('GET /api/v1/health launch proof (specs/http RULES R54)', () => {
  it('carries launchProof = HMAC-SHA256(token, nonce) when a launch nonce is configured', async () => {
    const { statusCode, body } = await healthBody(TOKEN, NONCE)
    expect(statusCode).toBe(200)
    expect(body.status).toBe('ok')
    expect(body.launchProof).toBe(expectedProof(TOKEN, NONCE))
    expect(body.launchProof).toMatch(/^[0-9a-f]{64}$/)
  })

  it('matches the fixed derivation vector shared with the desktop shell', async () => {
    const { body } = await healthBody(TOKEN, NONCE)
    expect(body.launchProof).toBe(FIXED_VECTOR)
  })

  it('answers a body the protocol HealthSchema accepts — the client parses the real route with it', async () => {
    // Regression: the first build answered with `launchProof` while the strict
    // schema allowed only {status, version}; the desktop window showed
    // "response body failed the protocol schema" and never rendered.
    const withNonce = HealthSchema.safeParse((await healthBody(TOKEN, NONCE)).body)
    expect(withNonce.success).toBe(true)
    const withoutNonce = HealthSchema.safeParse((await healthBody('t0k3n')).body)
    expect(withoutNonce.success).toBe(true)
  })

  it('keeps the exact legacy shape {status, version} without a launch nonce (CLI serve)', async () => {
    const { statusCode, body } = await healthBody('t0k3n')
    expect(statusCode).toBe(200)
    expect(body).toEqual({ status: 'ok', version: '0.0.0' })
  })

  it('never reveals the nonce or the token in the response', async () => {
    const { body } = await healthBody(TOKEN, NONCE)
    const payload = JSON.stringify(body)
    expect(payload).not.toContain(NONCE)
    expect(payload).not.toContain(TOKEN)
  })

  it('derives a different proof for a different nonce or token', async () => {
    const { body } = await healthBody(TOKEN, 'c'.repeat(32))
    expect(body.launchProof).not.toBe(FIXED_VECTOR)
    const other = await healthBody('d'.repeat(64), NONCE)
    expect(other.body.launchProof).not.toBe(FIXED_VECTOR)
  })

  it('keeps the route bearer-exempt with a nonce configured (auth contract unchanged)', async () => {
    const app = createApp({
      token: TOKEN,
      launchNonce: NONCE,
      replay: async () => [],
      subscribe: () => () => {},
    })
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      status: 'ok',
      version: '0.0.0',
      launchProof: expectedProof(TOKEN, NONCE),
    })
  })
})
