import Fastify from 'fastify'

import { describe, expect, it } from 'vitest'

import type { SettingsDocument } from '@infinia/v2-protocol'

import { installErrorHandler } from '../errors.js'
import { registerSettingsRoutes } from './settings.js'

/**
 * S-15 route contract for the settings domain (spec S-14 E1–E9): one positive
 * and one error path per behaviour the service can raise, through the
 * structural `SettingsRouteDeps` seam.
 */

const DOC = {
  appearance: { theme: 'system', language: 'zh', fontSize: 14 },
  chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
  client: {},
  memory: { autoExtract: true, autoExtractScope: 'project' },
  // specs/projects R9 (card P1): the new group rides the document.
  projects: { lastProjectId: null },
  // specs/workflow R20: the budget limits, unlimited by default.
  budget: { windowMs: 86_400_000, maxTokens: null, maxRequests: null },
  // specs/settings R35 (2026-12-13): the context-management thresholds.
  context: { maxMessages: null, enabled: true, truncateThreshold: 50_000, compressEnabled: true, compressThreshold: 80, compressModel: null },
  system: { dataDir: '/data', version: '1.0.0' },
} as const

interface PatchCall {
  body: unknown
}

function world(patchImpl: (body: unknown) => Promise<SettingsDocument>): {
  patches: PatchCall[]
  register(): ReturnType<typeof Fastify>
} {
  const patches: PatchCall[] = []
  const app = Fastify({ logger: false })
  installErrorHandler(app)
  registerSettingsRoutes(app, {
    get: async () => ({ ...DOC }),
    patch: async (body: unknown) => {
      patches.push({ body })
      return patchImpl(body)
    },
  })
  return { patches, register: () => app }
}

/** A plain coded carrier — structurally identical to the agent's SettingsError. */
function codedError(code: string, path?: string): Error {
  const error = new Error(`settings failure: ${code}${path === undefined ? '' : ` at ${path}`}`)
  return Object.assign(error, { code, ...(path === undefined ? {} : { path }) })
}

describe('settings routes', () => {
  it('GET /api/v1/settings returns the whole document', async () => {
    const app = world(async () => ({ ...DOC })).register()
    const response = await app.inject({ method: 'GET', url: '/api/v1/settings' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual(DOC)
  })

  it('PATCH /api/v1/settings merges and returns the new document', async () => {
    const merged: SettingsDocument = { ...DOC, appearance: { ...DOC.appearance, theme: 'dark' } }
    const { patches, register } = world(async () => merged)
    const app = register()
    const response = await app.inject({
      method: 'PATCH',
      url: '/api/v1/settings',
      payload: { appearance: { theme: 'dark' } },
    })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual(merged)
    expect(patches[0]?.body).toEqual({ appearance: { theme: 'dark' } })
  })

  it('PATCH maps an unknown key / read-only touch to 400 INVALID_KEY with details.path', async () => {
    const app = world(async () => {
      throw codedError('INVALID_KEY', 'system')
    }).register()
    const response = await app.inject({
      method: 'PATCH',
      url: '/api/v1/settings',
      payload: { system: { version: '9.9.9' } },
    })
    expect(response.statusCode).toBe(400)
    expect(response.json()).toEqual({
      error: {
        code: 'INVALID_KEY',
        message: 'settings failure: INVALID_KEY at system',
        details: { path: 'system' },
      },
    })
  })

  it('PATCH maps a type mismatch to 400 INVALID_BODY with details.path', async () => {
    const app = world(async () => {
      throw codedError('INVALID_BODY', 'appearance.theme')
    }).register()
    const response = await app.inject({
      method: 'PATCH',
      url: '/api/v1/settings',
      payload: { appearance: { theme: 'blue' } },
    })
    expect(response.statusCode).toBe(400)
    const body = response.json()
    expect(body.error.code).toBe('INVALID_BODY')
    expect(body.error.details).toEqual({ path: 'appearance.theme' })
  })

  it('PATCH passes a non-object body through to the service and maps INVALID_BODY', async () => {
    const { patches, register } = world(async () => {
      throw codedError('INVALID_BODY')
    })
    const app = register()
    const response = await app.inject({ method: 'PATCH', url: '/api/v1/settings', payload: [] })
    expect(response.statusCode).toBe(400)
    expect(response.json().error.code).toBe('INVALID_BODY')
    expect(response.json().error.details).toBeUndefined()
    expect(patches[0]?.body).toEqual([])
  })
})
