import {
  CreateWebhookBodySchema,
  UpdateWebhookBodySchema,
  type CreateWebhookBody,
  type DeliveryList,
  type HookAccepted,
  type UpdateWebhookBody,
  type WebhookList,
  type WebhookTrigger,
} from '@infinia/v2-protocol'
import type { FastifyInstance, FastifyRequest } from 'fastify'

import { ApiError, sendError } from '../errors.js'
import { invalidBody, parseDeliveryQuery, parsePageQuery } from './helpers.js'
import type { DeliveryPageQuery, PageQuery } from './helpers.js'

/**
 * Webhook-trigger routes (S-11 R17/R18〔2026-12-14 补〕, specs/http route-table
 * rows 2026-12-14 + 路由表补记, card W2): the CRUD surface over
 * `WebhookRoutesDeps`, secret rotation, the per-trigger delivery ledger and
 * the unauthenticated inbound `POST /api/v1/hooks/:id`. Routes only parse
 * (protocol schemas), call the injected service and render; the signature
 * check, the delivery ledger and the run start live behind the seam (the
 * agent's `WebhookService`). Coded errors keep their string `code` — the
 * global envelope handler maps `WEBHOOK_SIGNATURE_INVALID` 401,
 * `WEBHOOK_NOT_FOUND` 404, `INVALID_BODY`/`INVALID_WORKFLOW_ID` 400,
 * `UNPROCESSABLE_WORKFLOW_INVALID` 422, `BUDGET_EXHAUSTED` 429.
 */

/** The inbound hook's request-body cap (S-11 R17: ≤ 64 KiB). */
export const HOOK_BODY_LIMIT_BYTES = 64 * 1024

/**
 * The webhook domain's service seam (S-11 R17, card W2; backed by the agent's
 * `WebhookService`). Every resource answer carries `publicUrl`
 * (`<publicBaseUrl>/api/v1/hooks/:id`) — the base is resolved per request
 * from the setting `client.webhookBaseUrl` when set, else the request's
 * `Origin` (specs/http 路由表补记), so the deps carry the resolver.
 */
export interface WebhookRoutesDeps {
  /** `client.webhookBaseUrl` when set, else the request's Origin (may be ''). */
  publicBase(origin: string | undefined): Promise<string>
  /** `GET /webhooks` — R5 pagination is applied by the service. */
  listWebhooks(query: PageQuery, publicBase: string): Promise<WebhookList>
  /** `POST /webhooks` — 201; the answer is the only one with the plaintext secret. */
  createWebhook(body: CreateWebhookBody, publicBase: string): Promise<WebhookTrigger>
  /** `GET /webhooks/:id`. */
  getWebhook(webhookId: string, publicBase: string): Promise<WebhookTrigger>
  /** `PUT /webhooks/:id` — whole replace of the mutable fields (S-11 R17). */
  updateWebhook(webhookId: string, body: UpdateWebhookBody, publicBase: string): Promise<WebhookTrigger>
  /** `DELETE /webhooks/:id` — 204. */
  deleteWebhook(webhookId: string): Promise<void>
  /** `POST /webhooks/:id/rotate` — 200 with the new plaintext secret. */
  rotateWebhook(webhookId: string, publicBase: string): Promise<WebhookTrigger>
  /** `GET /webhooks/:id/deliveries` — newest first (S-11 R18). */
  listDeliveries(webhookId: string, query: DeliveryPageQuery): Promise<DeliveryList>
  /**
   * `POST /hooks/:id` — the unauthenticated inbound delivery (202): verifies
   * the `x-infinia-signature` HMAC over the raw body, writes the R18 delivery
   * row and starts the run with `trigger:"webhook"`. Coded throws:
   * `WEBHOOK_NOT_FOUND`, `WEBHOOK_SIGNATURE_INVALID`, `INVALID_BODY`,
   * `WORKFLOW_NOT_FOUND` (answered 409 here, 404 on the workflow routes),
   * `UNPROCESSABLE_WORKFLOW_INVALID`, `BUDGET_EXHAUSTED`.
   */
  receive(webhookId: string, rawBody: Uint8Array, signature: string | undefined, event: string | undefined): Promise<HookAccepted>
}

function originOf(request: FastifyRequest): string | undefined {
  const origin = request.headers.origin
  const fromOrigin = Array.isArray(origin) ? origin[0] : origin
  if (fromOrigin !== undefined && fromOrigin !== '') return fromOrigin
  // Desktop and CLI clients send no Origin; the request host still names the
  // address the caller reached this server by.
  const host = request.headers.host
  const fromHost = Array.isArray(host) ? host[0] : host
  return fromHost === undefined ? undefined : `${request.protocol}://${fromHost}`
}

/**
 * The hook row's own status mapping (specs/http 409 table note): a workflow
 * deleted under a delivery answers 409 `WORKFLOW_NOT_FOUND` — distinct from
 * the workflow routes' 404 for the same code.
 */
function rethrowForHook(error: unknown): unknown {
  if ((error as { code?: unknown }).code !== 'WORKFLOW_NOT_FOUND') return error
  return new ApiError({
    code: 'WORKFLOW_NOT_FOUND',
    status: 409,
    message: error instanceof Error && error.message !== '' ? error.message : 'the webhook workflow no longer exists',
  })
}

function singleHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

/** The parser hands the raw bytes through unchanged (the service parses the JSON). */
function rawBytesOf(body: unknown): Uint8Array {
  if (Buffer.isBuffer(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
  if (body instanceof Uint8Array) return body
  // Fastify's built-in `text/plain` parser answers a string; encode it back.
  if (typeof body === 'string') return new TextEncoder().encode(body)
  return new Uint8Array(0)
}

/**
 * The inbound hook inside its own encapsulated scope: a route-scoped
 * content-type parser answers the hook's content types (`application/json`,
 * `application/*+json`, `text/*`) with the raw Buffer instead of the global
 * JSON parser, so `receive` can verify the signature over the exact bytes the
 * sender signed. Bodies beyond the 64 KiB cap are Fastify transport failures
 * (413), mapped here to the route table's `INVALID_BODY`.
 */
function registerHookScope(app: FastifyInstance, deps: WebhookRoutesDeps): void {
  void app.register(async (instance) => {
    const passthrough = (_request: FastifyRequest, payload: Buffer, done: (error: Error | null, body?: unknown) => void): void => {
      done(null, payload)
    }
    instance.addContentTypeParser('application/json', { parseAs: 'buffer', bodyLimit: HOOK_BODY_LIMIT_BYTES }, passthrough)
    instance.addContentTypeParser(/^application\/[\w!#$&.+-^_]+\+json/, { parseAs: 'buffer', bodyLimit: HOOK_BODY_LIMIT_BYTES }, passthrough)
    instance.addContentTypeParser(/^text\/.+/, { parseAs: 'buffer', bodyLimit: HOOK_BODY_LIMIT_BYTES }, passthrough)
    // Any other (or missing) content type still reaches the hook as raw bytes,
    // so the spec's INVALID_BODY — not a transport 415 — answers a non-JSON body.
    instance.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: HOOK_BODY_LIMIT_BYTES }, passthrough)
    // The route table's error column lists INVALID_BODY for oversized bodies
    // (not a 413 code), so the transport failure is mapped onto it.
    instance.setErrorHandler((error, _request, reply) => {
      if ((error as { statusCode?: unknown }).statusCode === 413) {
        sendError(
          reply,
          new ApiError({
            code: 'INVALID_BODY',
            message: `the request body exceeds the ${HOOK_BODY_LIMIT_BYTES} byte webhook limit`,
          }),
        )
        return reply
      }
      throw error
    })
    instance.post(
      '/api/v1/hooks/:id',
      { bodyLimit: HOOK_BODY_LIMIT_BYTES },
      async (request, reply) => {
        const { id } = request.params as { id: string }
        try {
          const accepted = await deps.receive(
            id,
            rawBytesOf(request.body),
            singleHeader(request.headers['x-infinia-signature']),
            singleHeader(request.headers['x-infinia-event']),
          )
          return reply.code(202).send(accepted)
        } catch (error) {
          throw rethrowForHook(error)
        }
      },
    )
  })
}

export function registerWebhookRoutes(app: FastifyInstance, deps: WebhookRoutesDeps): void {
  // GET /api/v1/webhooks.
  app.get('/api/v1/webhooks', async (request) =>
    // The base is applied per request, so a trigger created without one still
    // answers with an absolute address.
    deps.listWebhooks(parsePageQuery(request.query as Record<string, unknown>), await deps.publicBase(originOf(request))),
  )

  // POST /api/v1/webhooks — 201; the create answer carries the plaintext secret.
  app.post('/api/v1/webhooks', async (request, reply) => {
    const parsed = CreateWebhookBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    const base = await deps.publicBase(originOf(request))
    return reply.code(201).send(await deps.createWebhook(parsed.data, base))
  })

  // GET /api/v1/webhooks/:id/deliveries — newest first (S-11 R18); registered
  // before the `:id` read so the deeper static segment always wins.
  app.get('/api/v1/webhooks/:id/deliveries', async (request) => {
    const { id } = request.params as { id: string }
    return deps.listDeliveries(id, parseDeliveryQuery(request.query as Record<string, unknown>))
  })

  // GET /api/v1/webhooks/:id.
  app.get('/api/v1/webhooks/:id', async (request) => {
    const { id } = request.params as { id: string }
    return deps.getWebhook(id, await deps.publicBase(originOf(request)))
  })

  // PUT /api/v1/webhooks/:id — whole replace of the mutable fields.
  app.put('/api/v1/webhooks/:id', async (request) => {
    const { id } = request.params as { id: string }
    const parsed = UpdateWebhookBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    return deps.updateWebhook(id, parsed.data, await deps.publicBase(originOf(request)))
  })

  // DELETE /api/v1/webhooks/:id — 204.
  app.delete('/api/v1/webhooks/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    await deps.deleteWebhook(id)
    return reply.code(204).send()
  })

  // POST /api/v1/webhooks/:id/rotate — 200 with the new plaintext secret.
  app.post('/api/v1/webhooks/:id/rotate', async (request) => {
    const { id } = request.params as { id: string }
    return deps.rotateWebhook(id, await deps.publicBase(originOf(request)))
  })

  // POST /api/v1/hooks/:id — the unauthenticated inbound hook in its raw-byte
  // scope (signature over the exact request bytes, 202 {runId}).
  registerHookScope(app, deps)
}
