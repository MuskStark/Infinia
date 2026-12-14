import { TranslateBodySchema, type TranslateResult } from '@infinia/v2-protocol'
import type { FastifyInstance } from 'fastify'

import { invalidBody } from './helpers.js'

/**
 * Translate route (〔2026-12-13 补〕`POST /api/v1/translate`, specs/http R45,
 * specs/settings R43): the message footer's 翻译 action. One plain-text
 * model request through the injected service; the model comes from the
 * 翻译模型 → 快速模型 → 默认模型 chain. The service's coded failure
 * (`UNPROCESSABLE_NO_MODEL`, 422) reaches the envelope unchanged.
 */

export interface TranslateRouteDeps {
  translate(text: string, target: string, signal: AbortSignal): Promise<TranslateResult>
}

export function registerTranslateRoutes(app: FastifyInstance, deps: TranslateRouteDeps): void {
  app.post('/api/v1/translate', async (request) => {
    const parsed = TranslateBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    return deps.translate(parsed.data.text, parsed.data.target, request.raw.signal)
  })
}
