import { createHmac } from 'node:crypto'

import {
  FakeClock,
  FakeStorePort,
  type ByteSource,
  type CreateWebhookBody,
  type JsonValue,
  type Run,
  type RunTrigger,
  type SandboxLevel,
  type WebhookTrigger,
} from '@infinia/v2-protocol'

import { WorkflowError } from '../workflow/run-store.js'
import { WebhookService } from './webhook-service.js'
import type { WebhookWorkflowPort } from './webhook-service.js'

/**
 * Shared rig of the webhook tests (card W2, S-11 R17/R18〔2026-12-14 补〕 and
 * the signing triple of R17〔2026-12-29 补 · 安全审查〕): a fake workflow
 * port, deterministic secrets, the clock pinned at T0 and the sender-side
 * HMAC helpers (node:crypto, pinning the WebCrypto facility against a second
 * implementation).
 */

export const T0 = new Date(2026, 11, 3, 8, 0, 0, 0).getTime()
export const T0_ISO = new Date(T0).toISOString()

export function runShape(id: string, workflowId: string, trigger: RunTrigger): Run {
  return {
    id,
    workflowId,
    status: 'running',
    trigger,
    input: {},
    steps: [],
    startedAt: new Date().toISOString(),
  }
}

export class FakeWorkflows {
  readonly existsSet = new Set<string>(['w_1'])
  readonly started: Array<{ workflowId: string; input?: JsonValue; sandbox?: SandboxLevel; trigger: RunTrigger }> = []
  failNext: { code: 'BUDGET_EXHAUSTED' | 'UNPROCESSABLE_WORKFLOW_INVALID'; message: string } | null = null
  private counter = 0

  readonly port: WebhookWorkflowPort = {
    exists: async (workflowId) => this.existsSet.has(workflowId),
    startRunForTrigger: async (request) => {
      this.started.push({ ...request })
      if (!this.existsSet.has(request.workflowId)) {
        throw new WorkflowError('WORKFLOW_NOT_FOUND', `no workflow named "${request.workflowId}" is recorded`)
      }
      if (this.failNext !== null) throw new WorkflowError(this.failNext.code, this.failNext.message)
      this.counter += 1
      return runShape(`r_${this.counter}`, request.workflowId, request.trigger)
    },
  }
}

/** Deterministic but call-distinct 32-byte secrets: each byte mixes the call counter. */
export const random: ByteSource = (() => {
  let call = 0
  return {
    bytes: (count) => {
      call += 1
      return Uint8Array.from({ length: count }, (_, i) => (i + call * 37 + 1) % 251)
    },
  }
})()

export interface Rig {
  store: FakeStorePort
  clock: FakeClock
  workflows: FakeWorkflows
  service: WebhookService
}

/** Optional seams of the rig: a replaced workflow port and the claim poll delay. */
export interface RigOverrides {
  /** Replace the workflow port (e.g. a held start for the busy-claim test). */
  workflows?: WebhookWorkflowPort
  /** Poll delay of the event-id claim; tests without real timers pass an instant one. */
  delay?: (ms: number) => Promise<void>
}

export function rig(overrides: RigOverrides = {}): Rig {
  const store = new FakeStorePort()
  const clock = new FakeClock(T0)
  const workflows = new FakeWorkflows()
  let webhookCounter = 0
  let deliveryCounter = 0
  const service = new WebhookService({
    store,
    clock,
    workflows: overrides.workflows ?? workflows.port,
    random,
    generateWebhookId: () => `wh_${String(++webhookCounter).padStart(3, '0')}`,
    generateDeliveryId: () => `d_${String(++deliveryCounter).padStart(3, '0')}`,
    ...(overrides.delay !== undefined ? { delay: overrides.delay } : {}),
  })
  return { store, clock, workflows, service }
}

export async function createOk(
  service: WebhookService,
  overrides: Partial<CreateWebhookBody> = {},
  publicBase = 'https://example.test',
): Promise<WebhookTrigger> {
  return service.createWebhook({ name: '入站钩子', workflowId: 'w_1', ...overrides }, publicBase)
}

/** The lowercase-hex HMAC-SHA256 the sender computes (node:crypto reference). */
export function expectedSignature(secretHex: string, signingString: string): string {
  return createHmac('sha256', Buffer.from(secretHex, 'hex')).update(signingString, 'utf8').digest('hex')
}

/** The signing string of R17〔2026-12-29 补 · 安全审查〕: `<ts>\n<event-id>\n` + body. */
export function signingStringOf(timestamp: string, eventId: string, body: string): string {
  return `${timestamp}\n${eventId}\n${body}`
}

export interface SigningHeaders {
  'x-infinia-signature': string
  'x-infinia-timestamp': string
  'x-infinia-event-id': string
}

/** The three signing headers for `body` at the rig's clock time (T0). */
export function signedHeaders(
  secretHex: string,
  body: string,
  overrides: { timestamp?: string; eventId?: string; signature?: string } = {},
): SigningHeaders {
  const timestamp = overrides.timestamp ?? T0_ISO
  const eventId = overrides.eventId ?? `evt-${Math.random().toString(36).slice(2, 10)}`
  const signature = overrides.signature ?? expectedSignature(secretHex, signingStringOf(timestamp, eventId, body))
  return { 'x-infinia-signature': signature, 'x-infinia-timestamp': timestamp, 'x-infinia-event-id': eventId }
}
