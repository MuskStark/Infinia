import { describe, expect, it } from 'vitest'

import { EventSchema, type EventType } from './events.js'

// The two global frames of card R10 (〔2026-12-12 补〕): `account.updated`
// carries the whole local account state (specs/account「事件」), `store.changed`
// names an install, update or uninstall (specs/store「事件」). Split out of
// events.test.ts to keep every file under the 500-line rule.

const ISO = '2026-12-12T08:00:00.000Z'

function frame(type: EventType, payload: Record<string, unknown>) {
  return { seq: 1, ts: ISO, sessionId: '', turnId: null, type, payload }
}

const ACCOUNT = {
  id: 'acc_0123456789ab',
  email: 'a@b.co',
  displayName: 'A',
  avatarUrl: null,
  emailVerified: true,
  isPublisher: false,
  createdAt: ISO,
}

describe('account.updated (specs/account)', () => {
  it('accepts the three states of the machine', () => {
    const signedOut = EventSchema.safeParse(
      frame('account.updated', { state: 'signed-out', account: null, authorizing: null, lastErrorCode: null }),
    )
    const authorizing = EventSchema.safeParse(
      frame('account.updated', {
        state: 'authorizing',
        account: null,
        authorizing: { authorizeUrl: 'https://cloud.example/authorize?state=s', startedAt: ISO },
        lastErrorCode: null,
      }),
    )
    const signedIn = EventSchema.safeParse(
      frame('account.updated', {
        state: 'signed-in',
        account: ACCOUNT,
        authorizing: null,
        lastErrorCode: null,
        offline: false,
      }),
    )
    expect(signedOut.success && authorizing.success && signedIn.success).toBe(true)
  })

  it('refuses a state that contradicts the machine', () => {
    const noAuthorization = EventSchema.safeParse(
      frame('account.updated', { state: 'authorizing', account: null, authorizing: null, lastErrorCode: null }),
    )
    const accountWhileAuthorizing = EventSchema.safeParse(
      frame('account.updated', {
        state: 'authorizing',
        account: ACCOUNT,
        authorizing: { authorizeUrl: 'https://cloud.example/authorize', startedAt: ISO },
        lastErrorCode: null,
      }),
    )
    const signedInWithoutAccount = EventSchema.safeParse(
      frame('account.updated', { state: 'signed-in', account: null, authorizing: null, lastErrorCode: null }),
    )
    const unknownState = EventSchema.safeParse(
      frame('account.updated', { state: 'pending', account: null, authorizing: null, lastErrorCode: null }),
    )
    expect([noAuthorization.success, accountWhileAuthorizing.success, signedInWithoutAccount.success, unknownState.success]).toEqual([
      false,
      false,
      false,
      false,
    ])
  })
})

describe('store.changed (specs/store)', () => {
  it('accepts the three kinds, with and without a version', () => {
    const installed = EventSchema.safeParse(
      frame('store.changed', { kind: 'installed', packageId: 'app.infinia.a', version: '1.0.0' }),
    )
    const uninstalled = EventSchema.safeParse(
      frame('store.changed', { kind: 'uninstalled', packageId: 'app.infinia.a', version: null }),
    )
    expect(installed.success && uninstalled.success).toBe(true)
  })

  it('refuses an unknown kind and a missing package id', () => {
    const badKind = EventSchema.safeParse(
      frame('store.changed', { kind: 'removed', packageId: 'app.infinia.a', version: null }),
    )
    const noPackage = EventSchema.safeParse(frame('store.changed', { kind: 'updated', version: '1.1.0' }))
    expect(badKind.success).toBe(false)
    expect(noPackage.success).toBe(false)
  })
})
