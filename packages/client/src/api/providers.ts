import {
  ModelListSchema,
  ModelSchema,
  ModelSyncPreviewSchema,
  ProviderListSchema,
  ProviderSchema,
  TestResultSchema,
  type AddModelBody,
  type CreateProviderBody,
  type Model,
  type ModelList,
  type ModelSyncPreview,
  type Provider,
  type ProviderList,
  type SyncModelsBody,
  type TestRequest,
  type TestResult,
  type UpdateProviderBody,
} from '@infinia/v2-protocol'

import {
  buildQuery,
  fetchResource,
  fetchVoid,
  type ApiContext,
  type PageParams,
  type RequestOptions,
} from './http.js'

/**
 * Provider and global model routes (S-15 路由表「提供商」域, 8 routes).
 * `apiKey` is write-only (R23): bodies may carry it, responses never show it.
 * Tests always answer 200 with ok=false on failure (R24), but model listing
 * and sync can answer 502 UPSTREAM_PROVIDER_FAILED.
 */
export function createProvidersApi(ctx: ApiContext) {
  const page = (params: PageParams) => ({
    query: buildQuery({ cursor: params.cursor, limit: params.limit }),
  })

  return {
    /** GET /providers. */
    listProviders(params: PageParams = {}, options: RequestOptions = {}): Promise<ProviderList> {
      return fetchResource(ctx, ProviderListSchema, 'GET', '/api/v1/providers', page(params), options.signal)
    },

    /** POST /providers — 201 with hasApiKey, never the key itself. */
    createProvider(body: CreateProviderBody, options: RequestOptions = {}): Promise<Provider> {
      return fetchResource(ctx, ProviderSchema, 'POST', '/api/v1/providers', { body }, options.signal)
    },

    /** PATCH /providers/:id. */
    updateProvider(
      id: string,
      body: UpdateProviderBody,
      options: RequestOptions = {},
    ): Promise<Provider> {
      return fetchResource(
        ctx,
        ProviderSchema,
        'PATCH',
        `/api/v1/providers/${encodeURIComponent(id)}`,
        { body },
        options.signal,
      )
    },

    deleteProvider(id: string, options: RequestOptions = {}): Promise<void> {
      return fetchVoid(
        ctx,
        'DELETE',
        `/api/v1/providers/${encodeURIComponent(id)}`,
        {},
        options.signal,
      )
    },

    /**
     * POST /providers/:id/test — 200 + ok field even on failure (R24). R50
     * 〔2026-12-05 补, card C10〕: a `{modelId}` body selects the single-model
     * health probe (the route enforces its 30 s cap server-side); absent
     * body = the pre-R50 connection probe, byte-identical.
     */
    testProvider(id: string, body?: TestRequest, options: RequestOptions = {}): Promise<TestResult> {
      return fetchResource(
        ctx,
        TestResultSchema,
        'POST',
        `/api/v1/providers/${encodeURIComponent(id)}/test`,
        body === undefined ? {} : { body },
        options.signal,
      )
    },

    /** GET /providers/:id/models — 502 when the upstream is unreachable. */
    listProviderModels(
      id: string,
      params: PageParams = {},
      options: RequestOptions = {},
    ): Promise<ModelList> {
      return fetchResource(
        ctx,
        ModelListSchema,
        'GET',
        `/api/v1/providers/${encodeURIComponent(id)}/models`,
        page(params),
        options.signal,
      )
    },

    /**
     * POST /providers/:id/models/sync/preview — the upstream↔stored diff
     * without persisting (S-15 R49〔2026-12-05 补, card C9〕); 502 when the
     * upstream listing fails.
     */
    previewProviderModelsSync(id: string, options: RequestOptions = {}): Promise<ModelSyncPreview> {
      return fetchResource(
        ctx,
        ModelSyncPreviewSchema,
        'POST',
        `/api/v1/providers/${encodeURIComponent(id)}/models/sync/preview`,
        {},
        options.signal,
      )
    },

    /**
     * POST /providers/:id/models/sync — refresh from upstream (E20). An
     * absent body keeps the wholesale replace; a `{add,keep}` selection
     * applies the sync-preview choice (S-15 R49).
     */
    syncProviderModels(id: string, body?: SyncModelsBody, options: RequestOptions = {}): Promise<ModelList> {
      return fetchResource(
        ctx,
        ModelListSchema,
        'POST',
        `/api/v1/providers/${encodeURIComponent(id)}/models/sync`,
        body === undefined ? {} : { body },
        options.signal,
      )
    },

    /**
     * POST /providers/:id/models — create an override-backed custom model
     * (S-15 R51〔2026-12-05 补, card C12〕): 201 with the `custom:true` view;
     * a duplicate id (synced or custom) is 409 MODEL_ALREADY_EXISTS, the
     * synced list is never touched.
     */
    addProviderModel(id: string, body: AddModelBody, options: RequestOptions = {}): Promise<Model> {
      return fetchResource(
        ctx,
        ModelSchema,
        'POST',
        `/api/v1/providers/${encodeURIComponent(id)}/models`,
        { body },
        options.signal,
      )
    },

    /**
     * DELETE /providers/:id/models/:modelId — remove a custom model's
     * override (S-15 R51): 204; a synced or unknown id is 404
     * MODEL_NOT_FOUND.
     */
    removeProviderModel(id: string, modelId: string, options: RequestOptions = {}): Promise<void> {
      return fetchVoid(
        ctx,
        'DELETE',
        `/api/v1/providers/${encodeURIComponent(id)}/models/${encodeURIComponent(modelId)}`,
        {},
        options.signal,
      )
    },

    /** GET /models — every model across providers. */
    listModels(params: PageParams = {}, options: RequestOptions = {}): Promise<ModelList> {
      return fetchResource(ctx, ModelListSchema, 'GET', '/api/v1/models', page(params), options.signal)
    },
  }
}

export type ProvidersApi = ReturnType<typeof createProvidersApi>
