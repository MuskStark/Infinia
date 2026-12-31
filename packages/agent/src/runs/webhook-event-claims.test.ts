import { describe, expect, it } from 'vitest'

import { FakeClock, FakeStorePort, type JsonValue } from '@infinia/v2-protocol'

import {
  WEBHOOK_EVENT_CLAIM_STALE_MS,
  WEBHOOK_LEDGER_RETENTION,
  decodeStoredWebhookEventClaim,
  webhookEventClaimKey,
  webhookEventClaimPrefix,
  type StoredWebhookEventClaim,
} from './webhook-record.js'
import { WebhookEventClaims } from './webhook-event-claims.js'

// The atomic event-id claim behind the concurrent webhook dedupe (S-11 R17
// 〔2026-12-30 补 · 安全审查〕): exactly one concurrent caller of a
// (webhookId, event-id) pair owns it, the resolved claim replays the winner's
// run id, a released claim may be re-taken, an abandoned one is stolen past
// the stale horizon, and the per-trigger claims stay bounded like the ledger.

const T0 = new Date(2026, 11, 3, 8, 0, 0, 0).getTime()

/** Instant poll delay: every wait in these tests drains without real timers. */
const instant = async (): Promise<void> => undefined

function rigForClaims(delay: (ms: number) => Promise<void> = instant): {
  store: FakeStorePort
  clock: FakeClock
  claims: WebhookEventClaims
} {
  const store = new FakeStorePort()
  const clock = new FakeClock(T0)
  const claims = new WebhookEventClaims({ store, clock, delay })
  return { store, clock, claims }
}

async function plantClaim(
  store: FakeStorePort,
  webhookId: string,
  eventId: string,
  at: string,
  runId?: string,
): Promise<void> {
  const claim: StoredWebhookEventClaim = { webhookId, eventId, at }
  if (runId !== undefined) claim.runId = runId
  await store.set(webhookEventClaimKey(webhookId, eventId), claim as unknown as JsonValue)
}

describe('WebhookEventClaims (S-11 R17〔2026-12-30 补 · 安全审查〕)', () => {
  it('gives one caller the claim, re-arms after a release and replays after resolve', async () => {
    const { store, claims } = rigForClaims()
    const first = await claims.attempt('wh_1', 'evt-1', T0)
    expect(first.kind).toBe('owned')
    // The atomic insert really landed under the (webhookId, eventId) key.
    expect(await store.get(webhookEventClaimKey('wh_1', 'evt-1'))).toMatchObject({
      webhookId: 'wh_1',
      eventId: 'evt-1',
    })
    // A second caller of the same id cannot own it while it is unresolved.
    const second = await claims.attempt('wh_1', 'evt-1', T0)
    expect(second.kind).toBe('busy')
    if (first.kind !== 'owned') throw new Error('first attempt must own the claim')
    // A release of the unresolved claim frees the id for the next delivery.
    await claims.release('wh_1', 'evt-1', first.at)
    expect(await store.get(webhookEventClaimKey('wh_1', 'evt-1'))).toBeNull()
    const retaken = await claims.attempt('wh_1', 'evt-1', T0)
    expect(retaken.kind).toBe('owned')
    if (retaken.kind !== 'owned') throw new Error('re-take must own the claim')
    await claims.resolve('wh_1', 'evt-1', retaken.at, 'r_9')
    // The resolved claim replays the winner's run id…
    await expect(claims.attempt('wh_1', 'evt-1', T0)).resolves.toEqual({ kind: 'replay', runId: 'r_9' })
    // …and a release can never un-bind a delivered run.
    await claims.release('wh_1', 'evt-1', retaken.at)
    await expect(claims.attempt('wh_1', 'evt-1', T0)).resolves.toEqual({ kind: 'replay', runId: 'r_9' })
  })

  it('waits out an in-flight claim and replays once the winner resolves it', async () => {
    const { store } = rigForClaims()
    await plantClaim(store, 'wh_1', 'evt-live', new Date(T0).toISOString())
    // The first poll still sees the claim unresolved; the winner's write
    // lands "during" the loser's wait and the loser answers its run id.
    let polls = 0
    const claims = new WebhookEventClaims({
      store,
      clock: new FakeClock(T0),
      delay: async () => {
        polls += 1
        if (polls === 1) await plantClaim(store, 'wh_1', 'evt-live', new Date(T0).toISOString(), 'r_live')
      },
    })
    await expect(claims.attempt('wh_1', 'evt-live', T0)).resolves.toEqual({ kind: 'replay', runId: 'r_live' })
    expect(polls).toBe(1)
  })

  it('reports a released claim so the caller may re-attempt immediately', async () => {
    const { store, claims } = rigForClaims()
    await plantClaim(store, 'wh_1', 'evt-gone', new Date(T0).toISOString())
    const claimsWithFailingWinner = new WebhookEventClaims({
      store,
      clock: new FakeClock(T0),
      delay: async () => {
        await store.delete(webhookEventClaimKey('wh_1', 'evt-gone'))
      },
    })
    await expect(claimsWithFailingWinner.attempt('wh_1', 'evt-gone', T0)).resolves.toEqual({ kind: 'released' })
    // The next attempt owns the id again.
    const retry = await claims.attempt('wh_1', 'evt-gone', T0)
    expect(retry.kind).toBe('owned')
  })

  it('steals a claim left unresolved past the stale horizon', async () => {
    const { store, claims } = rigForClaims()
    await plantClaim(
      store,
      'wh_1',
      'evt-abandoned',
      new Date(T0 - WEBHOOK_EVENT_CLAIM_STALE_MS - 60_000).toISOString(),
    )
    // Inside the horizon the claim still binds.
    const inside = new WebhookEventClaims({
      store,
      clock: new FakeClock(T0 - WEBHOOK_EVENT_CLAIM_STALE_MS),
      delay: instant,
    })
    await expect(inside.attempt('wh_1', 'evt-abandoned', T0 - WEBHOOK_EVENT_CLAIM_STALE_MS)).resolves.toEqual({
      kind: 'busy',
    })
    // Past it the claim is dropped and the id can be re-taken.
    const outcome = await claims.attempt('wh_1', 'evt-abandoned', T0)
    expect(outcome.kind).toBe('released')
    const retaken = await claims.attempt('wh_1', 'evt-abandoned', T0)
    expect(retaken.kind).toBe('owned')
    const planted = decodeStoredWebhookEventClaim(await store.get(webhookEventClaimKey('wh_1', 'evt-abandoned')))
    expect(planted?.at).toBe(new Date(T0).toISOString())
    expect(planted?.runId).toBeUndefined()
  })

  it('keeps the trigger claims bounded to the ledger retention, oldest first, per trigger', async () => {
    const { store, claims } = rigForClaims()
    const total = WEBHOOK_LEDGER_RETENTION + 3
    for (let index = 1; index <= total; index += 1) {
      await plantClaim(store, 'wh_1', `evt-${index}`, new Date(T0 + index).toISOString())
    }
    await plantClaim(store, 'wh_2', 'evt-other', new Date(T0).toISOString())
    const outcome = await claims.attempt('wh_1', 'evt-new', T0 + total + 1)
    expect(outcome.kind).toBe('owned')
    // The newest WEBHOOK_LEDGER_RETENTION claims stay (the new one included);
    // the four oldest are gone.
    const keys = await store.list(webhookEventClaimPrefix('wh_1'))
    expect(keys).toHaveLength(WEBHOOK_LEDGER_RETENTION)
    expect(await store.get(webhookEventClaimKey('wh_1', 'evt-1'))).toBeNull()
    expect(await store.get(webhookEventClaimKey('wh_1', 'evt-4'))).toBeNull()
    expect(decodeStoredWebhookEventClaim(await store.get(webhookEventClaimKey('wh_1', 'evt-5')))!.at).toBe(
      new Date(T0 + 5).toISOString(),
    )
    // Another trigger's claims are untouched.
    expect(await store.list(webhookEventClaimPrefix('wh_2'))).toHaveLength(1)
  })

  it('encodes the event id so distinct ids never share a claim key', async () => {
    const { store, claims } = rigForClaims()
    const first = await claims.attempt('wh_1', 'a/b', T0)
    expect(first.kind).toBe('owned')
    // 'a/b' percent-encodes to 'a%2Fb'; the literal 'a%2Fb' encodes to
    // 'a%252Fb' — a different key, so it is a genuinely different event id.
    const second = await claims.attempt('wh_1', 'a%2Fb', T0)
    expect(second.kind).toBe('owned')
    const unicode = await claims.attempt('wh_1', '部署-完成', T0)
    expect(unicode.kind).toBe('owned')
    expect(await store.list(webhookEventClaimPrefix('wh_1'))).toHaveLength(3)
  })
})
