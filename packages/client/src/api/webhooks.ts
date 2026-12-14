import {
  DeliveryListSchema,
  WebhookListSchema,
  WebhookTriggerSchema,
  type CreateWebhookBody,
  type DeliveryList,
  type UpdateWebhookBody,
  type WebhookList,
  type WebhookTrigger,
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
 * Webhook-trigger routes (S-11 R17/R18〔2026-12-14 补〕, card W2): CRUD over
 * `/webhooks`, secret rotation and the per-trigger delivery ledger. The
 * plaintext `secret` appears only in the create/rotate answers (S-11 R17);
 * every other answer omits it.
 */
export function createWebhooksApi(ctx: ApiContext) {
  return {
    /** GET /webhooks — resources carry the resolved `publicUrl`, never the secret. */
    list(params: PageParams = {}, options: RequestOptions = {}): Promise<WebhookList> {
      return fetchResource(
        ctx,
        WebhookListSchema,
        'GET',
        '/api/v1/webhooks',
        { query: buildQuery({ cursor: params.cursor, limit: params.limit }) },
        options.signal,
      )
    },

    /** POST /webhooks — 201; the answer is the one carrying the plaintext `secret`. */
    create(body: CreateWebhookBody, options: RequestOptions = {}): Promise<WebhookTrigger> {
      return fetchResource(ctx, WebhookTriggerSchema, 'POST', '/api/v1/webhooks', { body }, options.signal)
    },

    /** GET /webhooks/:id. */
    get(id: string, options: RequestOptions = {}): Promise<WebhookTrigger> {
      return fetchResource(
        ctx,
        WebhookTriggerSchema,
        'GET',
        `/api/v1/webhooks/${encodeURIComponent(id)}`,
        {},
        options.signal,
      )
    },

    /** PUT /webhooks/:id — whole replace of the mutable fields (S-11 R17). */
    update(id: string, body: UpdateWebhookBody, options: RequestOptions = {}): Promise<WebhookTrigger> {
      return fetchResource(
        ctx,
        WebhookTriggerSchema,
        'PUT',
        `/api/v1/webhooks/${encodeURIComponent(id)}`,
        { body },
        options.signal,
      )
    },

    /** DELETE /webhooks/:id — 204; the delivery ledger stays (audit is append-only). */
    remove(id: string, options: RequestOptions = {}): Promise<void> {
      return fetchVoid(
        ctx,
        'DELETE',
        `/api/v1/webhooks/${encodeURIComponent(id)}`,
        {},
        options.signal,
      )
    },

    /** POST /webhooks/:id/rotate — 200 with the new plaintext `secret`. */
    rotate(id: string, options: RequestOptions = {}): Promise<WebhookTrigger> {
      return fetchResource(
        ctx,
        WebhookTriggerSchema,
        'POST',
        `/api/v1/webhooks/${encodeURIComponent(id)}/rotate`,
        {},
        options.signal,
      )
    },

    /** GET /webhooks/:id/deliveries — newest first, `limit` 1–100 (default 20, S-11 R18). */
    deliveries(id: string, params: PageParams = {}, options: RequestOptions = {}): Promise<DeliveryList> {
      return fetchResource(
        ctx,
        DeliveryListSchema,
        'GET',
        `/api/v1/webhooks/${encodeURIComponent(id)}/deliveries`,
        { query: buildQuery({ cursor: params.cursor, limit: params.limit }) },
        options.signal,
      )
    },
  }
}

export type WebhooksApi = ReturnType<typeof createWebhooksApi>
