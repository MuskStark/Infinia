import { randomBytes } from 'node:crypto'

import { WebhookService, WORKFLOWS_ITEM_PREFIX } from '@infinia/v2-agent'
import type { SettingsService, WorkflowService } from '@infinia/v2-agent'
import type { ByteSource, Clock, Logger, StorePort } from '@infinia/v2-protocol'
import type { WebhookRoutesDeps } from '@infinia/v2-server'

/**
 * Webhook host wiring (S-11 R17/R18〔2026-12-14 补〕, card W2): the
 * WebhookService over the shared store with the workflow engine as its
 * delivery port, 32-byte secrets from `node:crypto.randomBytes`, and the
 * route deps the server's webhook routes consume. `publicUrl` is resolved per
 * request — the setting `client.webhookBaseUrl` when set (the user fills in
 * the externally reachable address), else the request's `Origin`
 * (specs/http 路由表补记).
 */

/** The `client.webhookBaseUrl` reader (specs/http 路由表补记; default empty). */
export function parseWebhookBaseUrl(client: unknown): string {
  if (typeof client !== 'object' || client === null || Array.isArray(client)) return ''
  const raw = (client as Record<string, unknown>).webhookBaseUrl
  if (typeof raw !== 'string') return ''
  const trimmed = raw.trim()
  return trimmed === '' ? '' : trimmed.replace(/\/+$/, '')
}

/** Cryptographically random secret bytes (S-11 R17: 32 random bytes). */
const nodeRandom: ByteSource = { bytes: (count) => new Uint8Array(randomBytes(count)) }

export interface WebhookWiring {
  store: StorePort
  clock: Clock
  /** The workflow engine: existence check and trigger deliveries. */
  workflows: WorkflowService
  /** The settings document behind `client.webhookBaseUrl` (read live). */
  settings: SettingsService
  logger?: Logger
}

export interface WiredWebhooks {
  /** The service seam behind `/webhooks` and `/hooks/:id`. */
  service: WebhookService
  routeDeps: WebhookRoutesDeps
}

export function wireWebhooks(wiring: WebhookWiring): WiredWebhooks {
  const workflows = wiring.workflows
  const service = new WebhookService({
    store: wiring.store,
    clock: wiring.clock,
    workflows: {
      exists: async (workflowId) => (await wiring.store.get(WORKFLOWS_ITEM_PREFIX + workflowId)) !== null,
      startRunForTrigger: (request) => workflows.startRunForTrigger(request),
    },
    random: nodeRandom,
    ...(wiring.logger !== undefined ? { logger: wiring.logger } : {}),
  })
  const routeDeps: WebhookRoutesDeps = {
    publicBase: async (origin) => {
      try {
        const document = await wiring.settings.get()
        const configured = parseWebhookBaseUrl((document as { client?: unknown }).client)
        if (configured !== '') return configured
      } catch {
        // An unreadable settings document falls through to the Origin.
      }
      return origin ?? ''
    },
    listWebhooks: (query, publicBase) => service.listWebhooks(query, publicBase),
    createWebhook: (body, publicBase) => service.createWebhook(body, publicBase),
    getWebhook: (webhookId, publicBase) => service.getWebhook(webhookId, publicBase),
    updateWebhook: (webhookId, body, publicBase) => service.updateWebhook(webhookId, body, publicBase),
    deleteWebhook: (webhookId) => service.deleteWebhook(webhookId),
    rotateWebhook: (webhookId, publicBase) => service.rotateWebhook(webhookId, publicBase),
    listDeliveries: (webhookId, query) => service.listDeliveries(webhookId, query),
    receive: (webhookId, rawBody, signature, timestamp, eventId, event) =>
      service.receive(webhookId, rawBody, signature, timestamp, eventId, event),
  }
  return { service, routeDeps }
}
