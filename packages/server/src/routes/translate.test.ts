import Fastify from 'fastify'
import { describe, expect, it } from 'vitest'

import { createApp } from '../app.js'
import { installErrorHandler } from '../errors.js'
import { registerTranslateRoutes, type TranslateRouteDeps } from './translate.js'

/**
 * `POST /api/v1/translate` (〔2026-12-13 补〕specs/http R45, specs/settings
 * R43): strict body validation, the service's answer as `200 TranslateResult`,
 * and the coded no-model failure on the envelope.
 */

describe('POST /api/v1/translate through createApp', () => {
  it('is registered when the composition root passes the seam (real-app regression)', async () => {
    const app = createApp({
      token: 't0k3n',
      replay: async () => [],
      subscribe: () => () => {},
      translate: { translate: async () => ({ text: '你好', modelId: 'm-translate' }) },
    })
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/translate',
      headers: { authorization: 'Bearer t0k3n' },
      payload: { text: 'Hello', target: '中文' },
    })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ text: '你好', modelId: 'm-translate' })
  })
})

function appWith(deps: TranslateRouteDeps): ReturnType<typeof Fastify> {
  const app = Fastify({ logger: false })
  installErrorHandler(app)
  registerTranslateRoutes(app, deps)
  return app
}

describe('POST /api/v1/translate', () => {
  it('answers the translation and the model that produced it', async () => {
    const calls: { text: string; target: string }[] = []
    const app = appWith({
      translate: async (text, target) => {
        calls.push({ text, target })
        return { text: '你好', modelId: 'm-translate' }
      },
    })
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/translate',
      payload: { text: 'Hello', target: '中文' },
    })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ text: '你好', modelId: 'm-translate' })
    expect(calls).toEqual([{ text: 'Hello', target: '中文' }])
  })

  it('rejects an empty text, an empty target and extra fields with 400 INVALID_BODY', async () => {
    const app = appWith({
      translate: async () => ({ text: 'x', modelId: 'm' }),
    })
    for (const payload of [
      { text: '', target: '中文' },
      { text: 'Hello', target: '  ' },
      { text: 'Hello' },
      { text: 'Hello', target: '中文', extra: 1 },
    ]) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/translate',
        payload,
      })
      expect(response.statusCode).toBe(400)
      expect(response.json().error.code).toBe('INVALID_BODY')
    }
  })

  it('maps the coded no-model failure onto 422', async () => {
    const app = appWith({
      translate: async () => {
        throw Object.assign(new Error('no model is configured for translation'), { code: 'UNPROCESSABLE_NO_MODEL' })
      },
    })
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/translate',
      payload: { text: 'Hello', target: '中文' },
    })
    expect(response.statusCode).toBe(422)
    expect(response.json().error.code).toBe('UNPROCESSABLE_NO_MODEL')
  })
})
