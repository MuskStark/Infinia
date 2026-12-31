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
import { WebhookDeliveryLedger } from './webhook-ledger.js'
import type { DeliveryPageQuery } from './webhook-ledger.js'
import { WebhookEventClaims, type EventClaimOwnership } from './webhook-event-claims.js'
import { hmacSha256Hex, signaturesEqual, signingString, timestampMsOf } from './webhook-signing.js'
import {
  WEBHOOKS_ITEM_PREFIX,
  WEBHOOK_RATE_WINDOW_LIMIT,
  WEBHOOK_RATE_WINDOW_MS,
  WEBHOOK_TIMESTAMP_SKEW_MS,
  decodeStoredWebhook,
  hexBytesOf,
  hexOf,
  projectWebhook,
  webhookRateCounterKey,
  type StoredWebhook,
} from './webhook-record.js'

/**
 * WebhookService (S-11 R17/R18〔2026-12-14 补〕, card W2): the service seam
 * behind the server's `WebhookRoutesDeps` — webhook-trigger CRUD over
 * `StorePort`, secret rotation, the delivery ledger and the unauthenticated
 * inbound `receive` entry. The signing secret is 32 random bytes from the
 * injected `ByteSource`, stored lowercase-hex and shown only in the
 * create/rotate answers (S-11 R17). The signature check〔2026-12-29 补 ·
 * 安全审查〕covers the signing string `<x-infinia-timestamp>\n
 * <x-infinia-event-id>\n` plus the raw request-body bytes — HMAC-SHA256
 * through WebCrypto, the same standard-globals hashing facility the account
 * PKCE code already uses (the agent core imports no `node:crypto`); the
 * compare is constant-time, the timestamp must sit inside the ±5-minute
 * skew window, and a repeat event id replays the original run instead of
 * starting a new one. Acceptance is atomic per event id〔2026-12-30 补 ·
 * 安全审查〕: a concurrent pair dedupes on one `setIfAbsent` insert of the
 * `(webhookId, eventId)` claim — no read-then-write — so exactly one
 * concurrent delivery of an event id starts a run and the loser answers the
 * same replay response. Coded domain errors keep their string `code`
 * (`WEBHOOK_NOT_FOUND` 404, `WEBHOOK_SIGNATURE_INVALID` 401,
 * `INVALID_BODY` 400, `INVALID_WORKFLOW_ID` 400, `RATE_LIMITED` 429,
 * rethrown runner codes such as `WORKFLOW_NOT_FOUND` 409 and
 * `BUDGET_EXHAUSTED` 429); HTTP mapping stays in the server layer.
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
  | 'RATE_LIMITED'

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
  /** Wait between claim-resolution polls (test seam); defaults to a timer. */
  delay?: (ms: number) => Promise<void>
}

/** The request body cap (S-11 R17: ≤ 64 KiB). */
export const WEBHOOK_BODY_LIMIT_BYTES = 64 * 1024

let idCounter = 0

function defaultId(prefix: string): string {
  idCounter += 1
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

export class WebhookService {
  private readonly deps: WebhookServiceDeps
  private readonly ledger: WebhookDeliveryLedger
  private readonly claims: WebhookEventClaims

  constructor(deps: WebhookServiceDeps) {
    this.deps = deps
    this.ledger = new WebhookDeliveryLedger({
      store: deps.store,
      generateDeliveryId: () => deps.generateDeliveryId?.() ?? defaultId('d'),
    })
    this.claims = new WebhookEventClaims({
      store: deps.store,
      clock: deps.clock,
      ...(deps.delay !== undefined ? { delay: deps.delay } : {}),
    })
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
   * key of the next record. `limit` clamps into 1–100 (default 20). The walk
   * stays inside the trigger's own bounded key space (R18〔2026-12-29 补〕).
   */
  async listDeliveries(webhookId: string, query: WebhookDeliveryQuery = {}): Promise<DeliveryList> {
    await this.requireStored(webhookId)
    return this.ledger.list(webhookId, query as DeliveryPageQuery)
  }

  // --- inbound hook (S-11 R17) --------------------------------------------------

  /**
   * `POST /hooks/:id` — unauthenticated inbound delivery. Unknown or disabled
   * triggers raise `WEBHOOK_NOT_FOUND` and write no delivery row (there is
   * nothing to attach it to). The signature scheme (S-11 R17〔2026-12-29 补 ·
   * 安全审查〕) requires all three headers: a missing/empty
   * `x-infinia-timestamp` or `x-infinia-event-id`, a signature that does not
   * cover `<timestamp>\n<event-id>\n` + body, or a timestamp outside the
   * ±5-minute skew window raises `WEBHOOK_SIGNATURE_INVALID` with a rejected
   * row. A correctly signed request whose event id already has an accepted
   * row replays: `{runId, replayed:true}`, no new run, no new row. Two
   * concurrent deliveries of one event id accept atomically (R17〔2026-12-30
   * 补 · 安全审查〕): one `setIfAbsent` claim of `(webhookId, eventId)`
   * decides — the winner starts the run, the loser answers the winner's run
   * id as a replay, a winner that fails releases the claim so a
   * retransmission can retry, and a loser whose winner stays unresolved
   * past the poll bound answers `RATE_LIMITED` with a rejected row. Fresh
   * deliveries pass the per-trigger fixed-window budget (R17〔2026-12-29
   * 补〕: 30 per 60 s) — past it, `RATE_LIMITED` with a rejected row. A body
   * that is not a JSON object or exceeds 64 KiB raises `INVALID_BODY` with a
   * rejected row; a deleted workflow raises `WORKFLOW_NOT_FOUND` with a
   * rejected row; a runner-rejected start (`UNPROCESSABLE_WORKFLOW_INVALID`,
   * `BUDGET_EXHAUSTED`) writes its rejected row and rethrows the coded
   * error. Accepted starts answer `{runId}` and write one accepted row.
   */
  async receive(
    webhookId: string,
    rawBody: Uint8Array,
    signatureHeader: string | undefined,
    timestampHeader: string | undefined,
    eventIdHeader: string | undefined,
    eventHeader: string | undefined,
    clock?: Clock,
  ): Promise<HookAccepted> {
    const stored = await this.requireStoredOrNull(webhookId)
    if (stored === null || !stored.enabled) {
      throw new WebhookError('WEBHOOK_NOT_FOUND', `no enabled webhook named "${webhookId}" is recorded`)
    }
    const now = (clock ?? this.deps.clock).now()
    const at = new Date(now).toISOString()
    if (timestampHeader === undefined || timestampHeader === '' || eventIdHeader === undefined || eventIdHeader === '') {
      await this.appendDelivery(stored, at, { status: 'rejected', signatureOk: false, reason: 'WEBHOOK_SIGNATURE_INVALID' })
      throw new WebhookError(
        'WEBHOOK_SIGNATURE_INVALID',
        'the x-infinia-timestamp and x-infinia-event-id headers are required',
      )
    }
    const expected = await hmacSha256Hex(hexBytesOf(stored.secret), signingString(timestampHeader, eventIdHeader, rawBody))
    if (signatureHeader === undefined || !signaturesEqual(signatureHeader, expected)) {
      await this.appendDelivery(stored, at, { status: 'rejected', signatureOk: false, reason: 'WEBHOOK_SIGNATURE_INVALID' })
      throw new WebhookError(
        'WEBHOOK_SIGNATURE_INVALID',
        'the x-infinia-signature header is missing or does not match the signing string',
      )
    }
    const sentAt = timestampMsOf(timestampHeader)
    if (sentAt === null || Math.abs(now - sentAt) > WEBHOOK_TIMESTAMP_SKEW_MS) {
      await this.appendDelivery(stored, at, { status: 'rejected', signatureOk: false, reason: 'WEBHOOK_SIGNATURE_INVALID' })
      throw new WebhookError(
        'WEBHOOK_SIGNATURE_INVALID',
        `the x-infinia-timestamp header is unparseable or outside the ${WEBHOOK_TIMESTAMP_SKEW_MS / 1000}-second skew window`,
      )
    }
    // A repeat event id replays the original run (no new run, no new row) —
    // checked before the body parse, so a retransmission answers the original
    // delivery whatever its payload bytes (R17〔2026-12-29 补〕).
    const replayedRunId = await this.ledger.acceptedRunIdForEvent(stored.id, eventIdHeader)
    if (replayedRunId !== null) {
      this.deps.logger?.info('webhook replayed', { webhookId: stored.id, runId: replayedRunId })
      return { runId: replayedRunId, replayed: true }
    }
    // Concurrent deliveries of the same event id dedupe on one atomic insert
    // (R17〔2026-12-30 补 · 安全审查〕): the `setIfAbsent` of the
    // `(webhookId, eventId)` claim decides ownership — no read-then-write.
    // Only the winner continues; a loser answers the winner's run id exactly
    // like the sequential replay above, and one left hanging past the poll
    // bound answers RATE_LIMITED with a rejected row.
    const ownership = await this.ownEventId(stored.id, eventIdHeader, now)
    if (ownership.kind === 'replay') {
      this.deps.logger?.info('webhook replayed', { webhookId: stored.id, runId: ownership.runId })
      return { runId: ownership.runId, replayed: true }
    }
    if (ownership.kind === 'busy') {
      await this.appendDelivery(stored, at, { status: 'rejected', signatureOk: true, reason: 'RATE_LIMITED' })
      throw new WebhookError(
        'RATE_LIMITED',
        'the same x-infinia-event-id is still being processed by its previous delivery; retry shortly',
      )
    }
    const claimedAt = ownership.at
    try {
      // Per-trigger fixed-window budget (R17〔2026-12-29 补〕): the counter of
      // the current window gates the run start; the previous window's key goes
      // so only two keys per trigger ever exist.
      const windowIndex = Math.floor(now / WEBHOOK_RATE_WINDOW_MS)
      const delivered = await this.deps.store.nextCounter(webhookRateCounterKey(stored.id, windowIndex))
      await this.deps.store.delete(webhookRateCounterKey(stored.id, windowIndex - 1))
      if (delivered > WEBHOOK_RATE_WINDOW_LIMIT) {
        await this.appendDelivery(stored, at, { status: 'rejected', signatureOk: true, reason: 'RATE_LIMITED' })
        throw new WebhookError(
          'RATE_LIMITED',
          `the webhook exceeded its delivery budget of ${WEBHOOK_RATE_WINDOW_LIMIT} per ${WEBHOOK_RATE_WINDOW_MS / 1000} seconds`,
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
          reason:
            thrown instanceof Error && 'code' in thrown && typeof thrown.code === 'string' ? thrown.code : 'INTERNAL',
        })
        throw thrown
      }
      await this.appendDelivery(stored, at, {
        status: 'accepted',
        signatureOk: true,
        runId: run.id,
        eventId: eventIdHeader,
      })
      // The claim resolves only after the accepted row is in (the winner's
      // generation; a stolen generation is left alone), so a concurrent loser
      // and any later retransmission replay the same run.
      await this.claims.resolve(stored.id, eventIdHeader, claimedAt, run.id)
      this.deps.logger?.info('webhook delivered', { webhookId: stored.id, runId: run.id })
      return { runId: run.id }
    } catch (thrown: unknown) {
      // A failed winner releases its claim generation: a retransmission of
      // the event id may retry the whole delivery (R17〔2026-12-30 补〕).
      await this.claims.release(stored.id, eventIdHeader, claimedAt)
      throw thrown
    }
  }

  // --- internals ----------------------------------------------------------------

  /**
   * The atomic event-id gate (R17〔2026-12-30 补 · 安全审查〕): loop until
   * this request either owns the id, answers the winner's replay, or gives
   * up busy. A `released` outcome — the previous owner failed its delivery
   * and freed the id — makes this request the fresh one: it re-attempts the
   * atomic insert at once.
   */
  private async ownEventId(webhookId: string, eventId: string, now: number): Promise<EventClaimOwnership> {
    for (;;) {
      const attempt = await this.claims.attempt(webhookId, eventId, now)
      if (attempt.kind !== 'released') return attempt
    }
  }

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

  /** Appends one delivery record through the bounded ledger (R18〔2026-12-29 补〕). */
  private async appendDelivery(
    stored: StoredWebhook,
    at: string,
    fields: { status: 'accepted' | 'rejected'; signatureOk: boolean; reason?: string; runId?: string; eventId?: string },
  ): Promise<void> {
    await this.ledger.append(stored, at, fields)
  }
}

/** Attaches the one-time plaintext secret to a create/rotate answer (R17). */
function withSecret(resource: WebhookTrigger, secret: string): WebhookTrigger {
  return { ...resource, secret }
}
