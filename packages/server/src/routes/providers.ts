import {
  AddModelBodySchema,
  CreateProviderBodySchema,
  SyncModelsBodySchema,
  TestRequestSchema,
  UpdateProviderBodySchema,
  type Model,
  type ModelList,
  type ModelSyncPreview,
  type Provider,
  type ProviderList,
  type TestResult,
} from '@infinia/v2-protocol'
import type { FastifyInstance } from 'fastify'

import { invalidBody, parsePageQuery } from './helpers.js'
import type { PageQuery } from './helpers.js'

/**
 * Provider routes (S-15 路由表「提供商」+ 启动域 `GET /api/v1/setup/status` +
 * `GET /api/v1/models`; R23 key hygiene, R24/R50 test semantics): twelve
 * routes over the injected service — the setup probe (`needsSetup` = no keyed
 * provider or no default model), list, create (201), patch, delete (204),
 * test (always 200 with `ok`; an optional `{modelId}` body selects the R50
 * single-model health probe, strict R6 validation), the per-provider model
 * list, its upstream sync preview (S-15 R49〔2026-12-05 补〕: the diff
 * without persisting) and sync (an optional `{add,keep}` selection; 502
 * `UPSTREAM_PROVIDER_FAILED` when the upstream fails, E20), the R51
 * custom-model add (201 with the `custom:true` view; duplicates → 409
 * `MODEL_ALREADY_EXISTS`) and remove (204; synced/unknown ids → 404
 * `MODEL_NOT_FOUND`), and the global model list. The service arrives through
 * this structural interface; the composition root passes the agent's
 * `ProviderService` (whose `ProviderListQuery` accepts the parsed `PageQuery`).
 */

export interface ProviderRoutesDeps {
  /** 启动域 `GET /setup/status`: configured-provider + default-model probe. */
  isConfigured(): Promise<{ hasProvider: boolean; hasDefaultModel: boolean }>
  /** `GET /providers` — R5-paginated list, `hasApiKey` only (R23). */
  list(query: PageQuery): Promise<ProviderList>
  /** `POST /providers` — validated body; write-only `apiKey`. */
  create(body: unknown): Promise<Provider>
  /** `PATCH /providers/:id` — missing `apiKey` keeps the stored one. */
  update(providerId: string, body: unknown): Promise<Provider>
  /** `DELETE /providers/:id` — 204. */
  remove(providerId: string): Promise<void>
  /**
   * `POST /providers/:id/test` — 200 + `ok`, never an HTTP error (R24);
   * the body arrives pre-validated (`undefined` without a body, R50).
   */
  test(providerId: string, body: unknown): Promise<TestResult>
  /** `GET /providers/:id/models` — the synced list. */
  models(providerId: string, query: PageQuery): Promise<ModelList>
  /** `POST …/models/sync/preview` — the upstream↔stored diff, nothing persisted (R49). */
  previewModels(providerId: string): Promise<ModelSyncPreview>
  /** `POST /providers/:id/models` — create an override-backed custom model (R51). */
  addModel(providerId: string, body: unknown): Promise<Model>
  /** `DELETE /providers/:id/models/:modelId` — 204; custom ids only (R51). */
  removeModel(providerId: string, modelId: string): Promise<void>
  /** `POST /providers/:id/models/sync` — refresh; absent body = wholesale. */
  syncModels(providerId: string, body: unknown, query: PageQuery): Promise<ModelList>
  /** `GET /models` — every provider's models. */
  listAllModels(query: PageQuery): Promise<ModelList>
}

export function registerProviderRoutes(app: FastifyInstance, deps: ProviderRoutesDeps): void {
  // GET /api/v1/setup/status — 启动域: setup stays pending until a provider
  // holds a stored key (R23) AND settings set a default model (R11).
  app.get('/api/v1/setup/status', async () => {
    const configured = await deps.isConfigured()
    return { needsSetup: !configured.hasProvider || !configured.hasDefaultModel }
  })

  // GET /api/v1/providers — the service applies the R5 cursor/limit itself.
  app.get('/api/v1/providers', async (request) => {
    return deps.list(parsePageQuery(request.query as Record<string, unknown>))
  })

  // POST /api/v1/providers — 201; strict body validation (R6).
  app.post('/api/v1/providers', async (request, reply) => {
    const parsed = CreateProviderBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    reply.code(201)
    return deps.create(parsed.data)
  })

  // PATCH /api/v1/providers/:id — 200; unknown id → 404 PROVIDER_NOT_FOUND (R7)
  // through the coded ProviderError the service throws.
  app.patch('/api/v1/providers/:id', async (request) => {
    const { id } = request.params as { id: string }
    const parsed = UpdateProviderBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    return deps.update(id, parsed.data)
  })

  // DELETE /api/v1/providers/:id — 204.
  app.delete('/api/v1/providers/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    await deps.remove(id)
    return reply.code(204).send()
  })

  // POST /api/v1/providers/:id/test — R24: always 200; the verdict is `ok`.
  // R50〔2026-12-05 补〕: an optional `{modelId}` body (strict R6 validation)
  // selects the single-model health probe; no body keeps R24 byte-identical.
  app.post('/api/v1/providers/:id/test', async (request) => {
    const { id } = request.params as { id: string }
    if (request.body !== undefined) {
      const parsed = TestRequestSchema.safeParse(request.body)
      if (!parsed.success) throw invalidBody(parsed.error)
      return deps.test(id, parsed.data)
    }
    return deps.test(id, undefined)
  })

  // GET /api/v1/providers/:id/models — R5 paging over the synced list.
  app.get('/api/v1/providers/:id/models', async (request) => {
    const { id } = request.params as { id: string }
    return deps.models(id, parsePageQuery(request.query as Record<string, unknown>))
  })

  // POST /api/v1/providers/:id/models/sync/preview — R49: the diff without
  // persisting; upstream failure → 502 via the coded service error.
  app.post('/api/v1/providers/:id/models/sync/preview', async (request) => {
    const { id } = request.params as { id: string }
    return deps.previewModels(id)
  })

  // POST /api/v1/providers/:id/models/sync — 200; the body is optional
  // (R49: `{add?,keep?}` selection, absent = wholesale replace, strict
  // validation when present); upstream failure → 502
  // UPSTREAM_PROVIDER_FAILED (R24/E20) via the coded service error.
  app.post('/api/v1/providers/:id/models/sync', async (request) => {
    const { id } = request.params as { id: string }
    if (request.body !== undefined) {
      const parsed = SyncModelsBodySchema.safeParse(request.body)
      if (!parsed.success) throw invalidBody(parsed.error)
    }
    return deps.syncModels(id, request.body, parsePageQuery(request.query as Record<string, unknown>))
  })

  // POST /api/v1/providers/:id/models — R51〔2026-12-05 补〕: create a custom
  // (override-backed) model; 201 with the `custom:true` view; a duplicate id
  // (synced or custom) → 409 MODEL_ALREADY_EXISTS and an unknown provider →
  // 404, both via the coded service error.
  app.post('/api/v1/providers/:id/models', async (request, reply) => {
    const { id } = request.params as { id: string }
    const parsed = AddModelBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    reply.code(201)
    return deps.addModel(id, parsed.data)
  })

  // DELETE /api/v1/providers/:id/models/:modelId — R51: 204, the override of
  // a custom id is deleted; a synced (even overridden) or unknown id → 404
  // MODEL_NOT_FOUND via the coded service error.
  app.delete('/api/v1/providers/:id/models/:modelId', async (request, reply) => {
    const { id, modelId } = request.params as { id: string; modelId: string }
    await deps.removeModel(id, modelId)
    return reply.code(204).send()
  })

  // GET /api/v1/models — the global model list across providers.
  app.get('/api/v1/models', async (request) => {
    return deps.listAllModels(parsePageQuery(request.query as Record<string, unknown>))
  })
}
