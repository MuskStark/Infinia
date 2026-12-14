import type {
  ByteSource,
  Clock,
  CreateWebhookBody,
  DeliveryList,
  HookAccepted,
  JsonValue,
  Logger,
  Run,
  RunTrigger,
  SandboxLevel,
  StorePort,
  UpdateWebhookBody,
  WebhookList,
  WebhookTrigger,
} from '@infinia/v2-protocol'

import { isPlainObject } from '../workflow/model.js'
import { WorkflowError } from '../workflow/run-store.js'
import {
  WEBHOOKS_ITEM_PREFIX,
  WEBHOOK_DELIVERY_PREFIX,
  WEBHOOK_DELIVERY_SEQ_KEY,
  decodeStoredWebhook,
  decodeStoredWebhookDelivery,
  hexBytesOf,
  hexOf,
  projectDelivery,
  projectWebhook,
  webhookDeliveryKey,
  type StoredWebhook,
  type StoredWebhookDelivery,
} from './webhook-record.js'

/**
 * WebhookService (S-11 R17/R18〔2026-12-14 补〕, card W2): the service seam
 * behind the server's `WebhookRoutesDeps` — webhook-trigger CRUD over
 * `StorePort`, secret rotation, the delivery ledger and the unauthenticated
 * inbound `receive` entry. The signing secret is 32 random bytes from the
 * injected `ByteSource`, stored lowercase-hex and shown only in the
 * create/rotate answers (S-11 R17). The signature check is HMAC-SHA256 over
 * the raw request-body bytes, computed through WebCrypto — the same
 * standard-globals hashing facility the account PKCE code already uses (the
 * agent core imports no `node:crypto`); the compare is constant-time.
 * Coded domain errors keep their string `code` (`WEBHOOK_NOT_FOUND` 404,
 * `WEBHOOK_SIGNATURE_INVALID` 401, `INVALID_BODY` 400,
 * `INVALID_WORKFLOW_ID` 400, rethrown runner codes such as
 * `WORKFLOW_NOT_FOUND` 409 and `BUDGET_EXHAUSTED` 429); HTTP mapping stays
 * in the server layer.
 */

/** The workflow surface the webhook domain needs (structurally backed by WorkflowService). */
export interface WebhookWorkflowPort {
  exists(workflowId: string): Promise<boolean>
  startRunForTrigger(request: {
    workflowId: string
    input?: JsonValue
    sandbox?: SandboxLevel
    trigger: RunTrigger
  }): Promise<Run>
}

/** R5 pagination parameters, structurally the server route's `PageQuery`. */
export interface WebhookListQuery {
  cursor?: string | undefined
  limit: number
}

/** Delivery-list pagination (S-11 R18): `limit` 1–100, default 20, newest first. */
export interface WebhookDeliveryQuery {
  cursor?: string | undefined
  limit?: number | undefined
}

/** Coded webhook-domain errors; the server maps the codes onto the S-15 table. */
export type WebhookErrorCode =
  | 'WEBHOOK_NOT_FOUND'
  | 'WEBHOOK_SIGNATURE_INVALID'
  | 'INVALID_BODY'
  | 'INVALID_WORKFLOW_ID'

export class WebhookError extends Error {
  readonly code: WebhookErrorCode

  constructor(code: WebhookErrorCode, message: string) {
    super(message)
    this.name = 'WebhookError'
    this.code = code
  }
}

export interface WebhookServiceDeps {
  store: StorePort
  clock: Clock
  workflows: WebhookWorkflowPort
  /** 32 random bytes per secret (S-11 R17); injected — the core does no I/O. */
  random: ByteSource
  logger?: Logger
  /** Id generators (test seam); defaults are `wh_`/`d_` time+counter ids. */
  generateWebhookId?: () => string
  generateDeliveryId?: () => string
}

/** The request body cap (S-11 R17: ≤ 64 KiB). */
export const WEBHOOK_BODY_LIMIT_BYTES = 64 * 1024

let idCounter = 0

function defaultId(prefix: string): string {
  idCounter += 1
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

/**
 * WebCrypto rejects views that may be backed by a `SharedArrayBuffer`; the
 * copy onto a plain ArrayBuffer matches the store domain's WebCrypto usage.
 */
function copyBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength))
  copy.set(bytes)
  return copy
}

/** Lowercase-hex HMAC-SHA256 over WebCrypto (the core's hashing facility). */
async function hmacSha256Hex(key: Uint8Array, message: Uint8Array): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    copyBytes(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const digest = await crypto.subtle.sign('HMAC', cryptoKey, copyBytes(message))
  return hexOf(new Uint8Array(digest))
}

/** Constant-time comparison; the length leaks, the content does not. */
function signaturesEqual(candidate: string, expected: string): boolean {
  const encoder = new TextEncoder()
  const left = encoder.encode(candidate)
  const right = encoder.encode(expected)
  if (left.length !== right.length) return false
  let diff = 0
  for (let i = 0; i < left.length; i += 1) diff |= (left[i] ?? 0) ^ (right[i] ?? 0)
  return diff === 0
}

export class WebhookService {
  private readonly deps: WebhookServiceDeps

  constructor(deps: WebhookServiceDeps) {
    this.deps = deps
  }

  // --- WebhookRoutesDeps ------------------------------------------------------

  /** `GET /webhooks` — newest first (createdAt descending), R5 pagination. */
  async listWebhooks(query: WebhookListQuery, publicBase?: string): Promise<WebhookList> {
    const keys = await this.deps.store.list(WEBHOOKS_ITEM_PREFIX)
    const stored: StoredWebhook[] = []
    for (const key of keys) {
      const record = decodeStoredWebhook(await this.deps.store.get(key))
      if (record !== null) stored.push(record)
    }
    stored.sort((a, b) =>
      a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1,
    )
    let start = 0
    if (query.cursor !== undefined) {
      const index = stored.findIndex((item) => item.id === query.cursor)
      if (index >= 0) start = index + 1
    }
    const slice = stored.slice(start, start + query.limit)
    const last = slice[slice.length - 1]
    const nextCursor = start + slice.length < stored.length && last !== undefined ? last.id : null
    return { items: slice.map((record) => projectWebhook(record, publicBase)), nextCursor }
  }

  /**
   * `POST /webhooks` — 201; the answer is the one place the plaintext secret
   * appears (S-11 R17). An unknown `workflowId` raises
   * `INVALID_WORKFLOW_ID` (route-table row).
   */
  async createWebhook(body: CreateWebhookBody, publicBase?: string): Promise<WebhookTrigger> {
    if (!(await this.deps.workflows.exists(body.workflowId))) {
      throw new WebhookError('INVALID_WORKFLOW_ID', `no workflow named "${body.workflowId}" is recorded`)
    }
    const stored: StoredWebhook = {
      id: this.deps.generateWebhookId?.() ?? defaultId('wh'),
      name: body.name,
      workflowId: body.workflowId,
      enabled: body.enabled !== false,
      secret: hexOf(this.deps.random.bytes(32)),
      createdAt: new Date(this.deps.clock.now()).toISOString(),
    }
    if (body.input !== undefined) stored.input = body.input
    if (body.sandbox !== undefined) stored.sandbox = body.sandbox
    await this.deps.store.set(WEBHOOKS_ITEM_PREFIX + stored.id, stored as unknown as JsonValue)
    return withSecret(projectWebhook(stored, publicBase), stored.secret)
  }

  /** `GET /webhooks/:id` — the resource without its secret. */
  async getWebhook(webhookId: string, publicBase?: string): Promise<WebhookTrigger> {
    return projectWebhook(await this.requireStored(webhookId), publicBase)
  }

  /**
   * `PUT /webhooks/:id` — whole replace of name/workflowId/input/sandbox/
   * enabled (S-11 R17): an absent optional field clears it. The secret is
   * kept (rotation is the `POST /webhooks/:id/rotate` entry).
   */
  async updateWebhook(webhookId: string, body: UpdateWebhookBody, publicBase?: string): Promise<WebhookTrigger> {
    const stored = await this.requireStored(webhookId)
    if (!(await this.deps.workflows.exists(body.workflowId))) {
      throw new WebhookError('INVALID_WORKFLOW_ID', `no workflow named "${body.workflowId}" is recorded`)
    }
    const replaced: StoredWebhook = { ...stored, name: body.name, workflowId: body.workflowId, enabled: body.enabled }
    delete replaced.input
    delete replaced.sandbox
    if (body.input !== undefined) replaced.input = body.input
    if (body.sandbox !== undefined) replaced.sandbox = body.sandbox
    await this.deps.store.set(WEBHOOKS_ITEM_PREFIX + webhookId, replaced as unknown as JsonValue)
    return projectWebhook(replaced, publicBase)
  }

  /** `DELETE /webhooks/:id` — the delivery ledger stays (audit is append-only). */
  async deleteWebhook(webhookId: string): Promise<void> {
    await this.requireStored(webhookId)
    await this.deps.store.delete(WEBHOOKS_ITEM_PREFIX + webhookId)
  }

  /** `POST /webhooks/:id/rotate` — new secret, answered once in plaintext (S-11 R17). */
  async rotateWebhook(webhookId: string, publicBase?: string): Promise<WebhookTrigger> {
    const stored = await this.requireStored(webhookId)
    const rotated: StoredWebhook = { ...stored, secret: hexOf(this.deps.random.bytes(32)) }
    await this.deps.store.set(WEBHOOKS_ITEM_PREFIX + webhookId, rotated as unknown as JsonValue)
    return withSecret(projectWebhook(rotated, publicBase), rotated.secret)
  }

  /**
   * `GET /webhooks/:id/deliveries` (S-11 R18) — the delivery ledger of one
   * trigger, newest first, keyset pagination where the cursor is the storage
   * key of the next record. `limit` clamps into 1–100 (default 20).
   */
  async listDeliveries(webhookId: string, query: WebhookDeliveryQuery = {}): Promise<DeliveryList> {
    await this.requireStored(webhookId)
    const limit =
      query.limit === undefined ? 20 : Math.min(100, Math.max(1, Math.floor(query.limit)))
    const keys = await this.deps.store.list(WEBHOOK_DELIVERY_PREFIX)
    let index = keys.length - 1
    if (query.cursor !== undefined && query.cursor !== '') {
      const at = keys.indexOf(query.cursor)
      if (at !== -1) index = at
    }
    const items: DeliveryList['items'] = []
    while (index >= 0 && items.length < limit) {
      const key = keys[index]
      if (key === undefined) break
      const record = decodeStoredWebhookDelivery(await this.deps.store.get(key))
      if (record !== null && record.webhookId === webhookId) items.push(projectDelivery(record))
      index -= 1
    }
    // The cursor is the next older record's key; null once the ledger is exhausted.
    const nextKey = index >= 0 ? keys[index] : undefined
    return { items, nextCursor: nextKey ?? null }
  }

  // --- inbound hook (S-11 R17) --------------------------------------------------

  /**
   * `POST /hooks/:id` — unauthenticated inbound delivery. Unknown or disabled
   * triggers raise `WEBHOOK_NOT_FOUND` and write no delivery row (there is
   * nothing to attach it to). A missing/mismatched signature raises
   * `WEBHOOK_SIGNATURE_INVALID` with a rejected row; a body that is not a
   * JSON object or exceeds 64 KiB raises `INVALID_BODY` with a rejected row;
   * a deleted workflow raises `WORKFLOW_NOT_FOUND` with a rejected row; a
   * runner-rejected start (`UNPROCESSABLE_WORKFLOW_INVALID`,
   * `BUDGET_EXHAUSTED`) writes its rejected row and rethrows the coded error.
   * Accepted starts answer `{runId}` and write one accepted row.
   */
  async receive(
    webhookId: string,
    rawBody: Uint8Array,
    signatureHeader: string | undefined,
    eventHeader: string | undefined,
    clock?: Clock,
  ): Promise<HookAccepted> {
    const stored = await this.requireStoredOrNull(webhookId)
    if (stored === null || !stored.enabled) {
      throw new WebhookError('WEBHOOK_NOT_FOUND', `no enabled webhook named "${webhookId}" is recorded`)
    }
    const at = new Date((clock ?? this.deps.clock).now()).toISOString()
    const expected = await hmacSha256Hex(hexBytesOf(stored.secret), rawBody)
    if (signatureHeader === undefined || !signaturesEqual(signatureHeader, expected)) {
      await this.appendDelivery(stored, at, { status: 'rejected', signatureOk: false, reason: 'WEBHOOK_SIGNATURE_INVALID' })
      throw new WebhookError(
        'WEBHOOK_SIGNATURE_INVALID',
        'the x-infinia-signature header is missing or does not match the request body',
      )
    }
    const parsed = this.parseBody(rawBody)
    if (parsed === null) {
      await this.appendDelivery(stored, at, { status: 'rejected', signatureOk: true, reason: 'INVALID_BODY' })
      throw new WebhookError('INVALID_BODY', 'the request body must be a JSON object of at most 64 KiB')
    }
    if (!(await this.deps.workflows.exists(stored.workflowId))) {
      await this.appendDelivery(stored, at, { status: 'rejected', signatureOk: true, reason: 'WORKFLOW_NOT_FOUND' })
      throw new WorkflowError('WORKFLOW_NOT_FOUND', `no workflow named "${stored.workflowId}" is recorded`)
    }
    // The trigger's own `input` is the default; the body overrides it key by
    // key; the x-infinia-event header joins as `event` (R17 as revised).
    const defaults = isPlainObject(stored.input) ? stored.input : {}
    const input: JsonValue =
      eventHeader === undefined
        ? { ...defaults, ...(parsed as Record<string, JsonValue>) }
        : { ...defaults, ...(parsed as Record<string, JsonValue>), event: eventHeader }
    let run: Run
    try {
      run = await this.deps.workflows.startRunForTrigger({
        workflowId: stored.workflowId,
        input,
        ...(stored.sandbox !== undefined ? { sandbox: stored.sandbox } : {}),
        trigger: 'webhook',
      })
    } catch (thrown: unknown) {
      await this.appendDelivery(stored, at, {
        status: 'rejected',
        signatureOk: true,
        reason: thrown instanceof Error && 'code' in thrown && typeof thrown.code === 'string' ? thrown.code : 'INTERNAL',
      })
      throw thrown
    }
    await this.appendDelivery(stored, at, { status: 'accepted', signatureOk: true, runId: run.id })
    this.deps.logger?.info('webhook delivered', { webhookId: stored.id, runId: run.id })
    return { runId: run.id }
  }

  // --- internals ----------------------------------------------------------------

  private parseBody(rawBody: Uint8Array): JsonValue | null {
    if (rawBody.byteLength > WEBHOOK_BODY_LIMIT_BYTES) return null
    let parsed: unknown
    try {
      parsed = JSON.parse(new TextDecoder().decode(rawBody))
    } catch {
      return null
    }
    return isPlainObject(parsed) ? (parsed as JsonValue) : null
  }

  private async requireStored(webhookId: string): Promise<StoredWebhook> {
    const stored = await this.requireStoredOrNull(webhookId)
    if (stored === null) {
      throw new WebhookError('WEBHOOK_NOT_FOUND', `no webhook named "${webhookId}" is recorded`)
    }
    return stored
  }

  private async requireStoredOrNull(webhookId: string): Promise<StoredWebhook | null> {
    return decodeStoredWebhook(await this.deps.store.get(WEBHOOKS_ITEM_PREFIX + webhookId))
  }

  /** Appends one delivery record under its zero-padded, time-ordered key (R18). */
  private async appendDelivery(
    stored: StoredWebhook,
    at: string,
    fields: { status: 'accepted' | 'rejected'; signatureOk: boolean; reason?: string; runId?: string },
  ): Promise<void> {
    const record: StoredWebhookDelivery = {
      id: this.deps.generateDeliveryId?.() ?? defaultId('d'),
      at,
      webhookId: stored.id,
      status: fields.status,
      signatureOk: fields.signatureOk,
    }
    if (fields.reason !== undefined) record.reason = fields.reason
    if (fields.runId !== undefined) record.runId = fields.runId
    await this.deps.store.set(webhookDeliveryKey(await this.nextDeliverySeq()), record as unknown as JsonValue)
  }

  private async nextDeliverySeq(): Promise<number> {
    const raw = await this.deps.store.get(WEBHOOK_DELIVERY_SEQ_KEY)
    if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0) {
      const seq = raw + 1
      await this.deps.store.set(WEBHOOK_DELIVERY_SEQ_KEY, seq)
      return seq
    }
    // Restart-safe fallback: the ledger is append-only, so its size is the seq.
    const existing = await this.deps.store.list(WEBHOOK_DELIVERY_PREFIX)
    const seq = existing.length + 1
    await this.deps.store.set(WEBHOOK_DELIVERY_SEQ_KEY, seq)
    return seq
  }
}

/** Attaches the one-time plaintext secret to a create/rotate answer (R17). */
function withSecret(resource: WebhookTrigger, secret: string): WebhookTrigger {
  return { ...resource, secret }
}
