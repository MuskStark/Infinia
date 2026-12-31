import type { Clock, JsonValue, StorePort } from '@infinia/v2-protocol'

import {
  WEBHOOK_EVENT_CLAIM_POLL_ATTEMPTS,
  WEBHOOK_EVENT_CLAIM_POLL_MS,
  WEBHOOK_EVENT_CLAIM_STALE_MS,
  WEBHOOK_LEDGER_RETENTION,
  decodeStoredWebhookEventClaim,
  webhookEventClaimKey,
  webhookEventClaimPrefix,
  type StoredWebhookEventClaim,
} from './webhook-record.js'

/**
 * The atomic event-id claim of the webhook inbound entry (S-11 R17〔2026-12-30
 * 补 · 安全审查〕). The sequential replay check reads the delivery ledger —
 * but the accepted row is written only after the run starts, so two
 * concurrent deliveries of one event id both used to pass it and both start a
 * run. Here the acceptance is one atomic insert instead: `StorePort.setIfAbsent`
 * on the `(webhookId, eventId)` key (unique key + `ON CONFLICT DO NOTHING`,
 * the counter store's primitive) — of any number of concurrent callers
 * exactly one owns the event id. Only the winner continues and starts a run;
 * a loser waits for the winner's run id and answers the same idempotent
 * replay a sequential repeat would get. The winner releases its claim when a
 * later gate fails (so a retransmission may retry) and records the run id on
 * success; a claim left unresolved past the stale horizon is treated as
 * abandoned by a crashed handler and may be re-taken. The per-trigger claims
 * stay bounded exactly like the ledger (R18): the newest
 * `WEBHOOK_LEDGER_RETENTION` are kept, pruned oldest-first on every win.
 */

/** The outcome of one claim attempt (what the inbound entry branches on). */
export type EventClaimAttempt =
  /** This caller won the atomic insert; it must `resolve` or `release` later. */
  | { kind: 'owned'; at: string }
  /** Another delivery owns the id and has started `runId` — answer the replay. */
  | { kind: 'replay'; runId: string }
  /** The claim vanished (released or stolen) — the caller may retry at once. */
  | { kind: 'released' }
  /** Still owned by an unresolved delivery past the poll bound — retry later. */
  | { kind: 'busy' }

/** What {@link WebhookEventClaims.attemptForOwner} resolves to: `released` was looped away. */
export type EventClaimOwnership = Exclude<EventClaimAttempt, { kind: 'released' }>

export interface WebhookEventClaimsOptions {
  store: StorePort
  clock: Clock
  /** Wait between resolution polls (test seam); defaults to a timer. */
  delay?: (ms: number) => Promise<void>
}

const defaultDelay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export class WebhookEventClaims {
  private readonly store: StorePort
  private readonly clock: Clock
  private readonly delay: (ms: number) => Promise<void>

  constructor(options: WebhookEventClaimsOptions) {
    this.store = options.store
    this.clock = options.clock
    this.delay = options.delay ?? defaultDelay
  }

  /**
   * Tries to take the `(webhookId, eventId)` token at moment `now`. One
   * atomic insert decides ownership (R17〔2026-12-30 补 · 安全审查〕); an
   * existing claim is awaited — bounded — for its winner's run id.
   */
  async attempt(webhookId: string, eventId: string, now: number): Promise<EventClaimAttempt> {
    const claim: StoredWebhookEventClaim = { webhookId, eventId, at: new Date(now).toISOString() }
    const won = await this.store.setIfAbsent(
      webhookEventClaimKey(webhookId, eventId),
      claim as unknown as JsonValue,
    )
    if (won) {
      await this.prune(webhookId)
      return { kind: 'owned', at: claim.at }
    }
    return this.awaitExisting(webhookId, eventId, now)
  }

  /**
   * Winner-only: records the started run on the claim generation this caller
   * won. A no-op if a stale-claim steal has replaced that generation — the
   * new owner's claim is never overwritten with the old run id.
   */
  async resolve(webhookId: string, eventId: string, claimedAt: string, runId: string): Promise<void> {
    const key = webhookEventClaimKey(webhookId, eventId)
    const stored = decodeStoredWebhookEventClaim(await this.store.get(key))
    if (stored === null || stored.at !== claimedAt || stored.runId !== undefined) return
    await this.store.set(key, { ...stored, runId } as unknown as JsonValue)
  }

  /**
   * Winner-only failure: releases the claim generation this caller won so a
   * retransmission of the event id can retry the whole delivery (a failed
   * delivery never binds the id, matching the sequential semantics). A no-op
   * if the generation was stolen meanwhile.
   */
  async release(webhookId: string, eventId: string, claimedAt: string): Promise<void> {
    const key = webhookEventClaimKey(webhookId, eventId)
    const stored = decodeStoredWebhookEventClaim(await this.store.get(key))
    if (stored === null || stored.at !== claimedAt || stored.runId !== undefined) return
    await this.store.delete(key)
  }

  /**
   * Another delivery owns the id: poll — bounded — for its outcome. A
   * resolved claim answers the winner's run id; a vanished claim reports
   * `released`; an unresolved claim past the stale horizon is dropped as
   * abandoned (the caller re-attempts and owns the id); a still-live claim
   * past the poll bound reports `busy`.
   */
  private async awaitExisting(webhookId: string, eventId: string, now: number): Promise<EventClaimAttempt> {
    for (let attempt = 0; attempt < WEBHOOK_EVENT_CLAIM_POLL_ATTEMPTS; attempt += 1) {
      const stored = decodeStoredWebhookEventClaim(await this.store.get(webhookEventClaimKey(webhookId, eventId)))
      if (stored === null || stored.webhookId !== webhookId || stored.eventId !== eventId) return { kind: 'released' }
      if (stored.runId !== undefined) return { kind: 'replay', runId: stored.runId }
      if (now - Date.parse(stored.at) > WEBHOOK_EVENT_CLAIM_STALE_MS) {
        await this.store.delete(webhookEventClaimKey(webhookId, eventId))
        return { kind: 'released' }
      }
      await this.delay(WEBHOOK_EVENT_CLAIM_POLL_MS)
    }
    return { kind: 'busy' }
  }

  /**
   * Keeps the trigger's claims within the ledger retention (R17〔2026-12-30
   * 补〕: the same `WEBHOOK_LEDGER_RETENTION` cap as R18) — the oldest claims
   * by `at` go once the key space grows past it. Keys alone carry no time
   * order, so the ages are read only when the cap is actually exceeded.
   */
  private async prune(webhookId: string): Promise<void> {
    const keys = await this.store.list(webhookEventClaimPrefix(webhookId))
    if (keys.length <= WEBHOOK_LEDGER_RETENTION) return
    const dated: Array<{ key: string; at: number }> = []
    for (const key of keys) {
      const claim = decodeStoredWebhookEventClaim(await this.store.get(key))
      const at = claim === null ? Number.NaN : Date.parse(claim.at)
      dated.push({ key, at: Number.isNaN(at) ? 0 : at })
    }
    dated.sort((left, right) => left.at - right.at)
    const stale = dated.length - WEBHOOK_LEDGER_RETENTION
    for (let index = 0; index < stale; index += 1) {
      const entry = dated[index]
      if (entry !== undefined) await this.store.delete(entry.key)
    }
  }
}
