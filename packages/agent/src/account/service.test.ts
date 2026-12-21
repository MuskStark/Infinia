import { describe, expect, it, vi } from 'vitest'

import type { Account, ByteSource, CredentialBlob, Event, TokenSet } from '@infinia/v2-protocol'
import { FakeClock, FakeLogger } from '@infinia/v2-protocol'

import { AccountError } from './errors.js'
import {
  FakeCloudAccountClient,
  FakeCredentialStore,
  FakeLoopbackHandle,
  FakeLoopbackListener,
  newHarness,
  type Harness,
} from './testing.js'
import { AccountService } from './service.js'
import type { AccountServiceOptions, CloudEndpoint } from './service.js'

/**
 * The local account state machine (specs/account S-24「本地账号状态」,
 * R15–R18, examples E15–E20). Every I/O seam is a fake from ./testing.js or
 * the protocol testing ports, so the service is exercised exactly as the
 * composition root wires it.
 */

const CLOUD_URL = 'https://cloud.example.test'

function account(displayName = 'Me'): Account {
  return {
    id: 'acc_0123456789ab',
    email: 'me@example.com',
    displayName,
    avatarUrl: null,
    emailVerified: true,
    isPublisher: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  }
}

function tokenSet(account: Account, accessToken = `at_${'a'.repeat(43)}`): TokenSet {
  return {
    accessToken,
    refreshToken: `rt_${'b'.repeat(43)}`,
    expiresIn: 1800,
    refreshExpiresIn: 2592000,
    account,
  }
}

const coded = (code: string): Error => Object.assign(new Error(`${code.toLowerCase()} failure`), { code })
const unauthorized = (): Error => coded('UNAUTHORIZED')
const invalidGrant = (): Error => coded('INVALID_GRANT')
const cloudUnreachable = (): Error => coded('CLOUD_UNREACHABLE')

/** Deterministic ByteSource; the exact values never matter to the service. */
const random: ByteSource = {
  bytes(count: number): Uint8Array {
    const out = new Uint8Array(count)
    for (let i = 0; i < count; i += 1) out[i] = (i * 13 + 5) % 256
    return out
  },
}

function credentialBlob(tokens: TokenSet = tokenSet(account())): CredentialBlob {
  return {
    version: 1,
    cloudUrl: CLOUD_URL,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    account: tokens.account,
  }
}

type UpdatedFrame = Extract<Event, { type: 'account.updated' }>

function frameStates(harness: Harness): string[] {
  return harness.frames
    .filter((event): event is UpdatedFrame => event.type === 'account.updated')
    .map((event) => event.payload.state)
}

/** R17: no access or refresh token may surface in state, frames or the log. */
function assertNoTokens(harness: Harness): void {
  const tokens = [
    harness.client.tokenSet.accessToken,
    harness.client.tokenSet.refreshToken,
    ...harness.client.refreshOutcomes.filter((value): value is TokenSet => !(value instanceof Error)),
  ]
  const surfaces = [JSON.stringify(harness.service.state()), JSON.stringify(harness.frames), JSON.stringify(harness.logger.entries)]
  for (const surface of surfaces) {
    for (const token of tokens) expect(surface).not.toContain(token)
  }
}

/** Drives sign-in up to `authorizing` and returns the browser-facing state. */
export async function signInToAuthorizing(harness: Harness): Promise<string> {
  const state = await harness.service.signIn()
  expect(state.state).toBe('authorizing')
  expect(state.authorizing).not.toBeNull()
  return new URL(state.authorizing!.authorizeUrl).searchParams.get('state')!
}

/** Fires the matching `code` callback and waits for the loopback reply. */
export async function completeSignIn(harness: Harness, state: string, replies = 1): Promise<void> {
  harness.handle().emit({ code: `ac_${'c'.repeat(43)}`, state })
  await vi.waitFor(() => expect(harness.handle().replies).toHaveLength(replies))
  await harness.service.reconcile() // flush the background profile reconciliation
}

describe('AccountService sign-in three states (E15)', () => {
  it('E15: signed-out → authorizing → signed-in, a frame per change, tokens stay local', async () => {
    const harness = await newHarness()
    expect(harness.service.state()).toEqual({
      state: 'signed-out',
      account: null,
      authorizing: null,
      lastErrorCode: null,
    })

    const authorizing = await harness.service.signIn()
    expect(authorizing.state).toBe('authorizing')
    expect(authorizing.authorizing!.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    const rawUrl = authorizing.authorizing!.authorizeUrl
    const urlPrefix = `${CLOUD_URL}/authorize?response_type=code&client_id=infinia-desktop&redirect_uri=http%3A%2F%2F127.0.0.1%3A`
    expect(rawUrl.startsWith(urlPrefix)).toBe(true)
    expect(rawUrl).toContain('&code_challenge_method=S256&')
    expect(rawUrl.endsWith('&scope=account')).toBe(true)
    const url = new URL(rawUrl)
    expect(url.searchParams.get('redirect_uri')).toBe(harness.handle().redirectUri)
    expect(url.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const state = url.searchParams.get('state')!
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(frameStates(harness)).toEqual(['authorizing'])

    await completeSignIn(harness, state)
    expect(harness.service.state()).toEqual({
      state: 'signed-in',
      account: account(),
      authorizing: null,
      lastErrorCode: null,
      offline: false,
    })
    expect(frameStates(harness)).toEqual(['authorizing', 'signed-in'])

    const [reply] = harness.handle().replies
    expect(reply!.status).toBe(200)
    expect(reply!.html).toContain('请返回 Infinia')
    expect(harness.handle().closed).toBe(true)

    const exchange = harness.client.calls.find((call) => call.method === 'exchangeCode')
    expect(exchange).toMatchObject({
      method: 'exchangeCode',
      detail: {
        code: `ac_${'c'.repeat(43)}`,
        redirectUri: harness.handle().redirectUri,
        deviceName: 'Infinia · macOS',
      },
    })
    expect((exchange!.detail as { codeVerifier: string }).codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/)

    const saved = harness.credentials.blob
    expect(saved?.accessToken.startsWith('at_')).toBe(true)
    expect(saved?.cloudUrl).toBe(CLOUD_URL)
    assertNoTokens(harness)
  })
})

describe('AccountService cancel and timeout (E16)', () => {
  it('E16: cancel returns to signed-out, closes the listener and publishes', async () => {
    const harness = await newHarness()
    const state = await signInToAuthorizing(harness)
    const after = await harness.service.cancelSignIn()
    expect(after.state).toBe('signed-out')
    expect(after.lastErrorCode).toBeNull()
    expect(frameStates(harness)).toEqual(['authorizing', 'signed-out'])
    expect(harness.handle().closed).toBe(true)
    harness.handle().emit({ code: `ac_${'c'.repeat(43)}`, state })
    expect(harness.handle().replies).toHaveLength(0) // listener closed: no callback accepted
    expect(harness.service.state().state).toBe('signed-out')
  })

  it('E16: the 5-minute timeout returns to signed-out and closes the listener', async () => {
    const harness = await newHarness()
    await signInToAuthorizing(harness)
    harness.clock.advance(300_000)
    expect(harness.service.state()).toMatchObject({ state: 'signed-out', lastErrorCode: null })
    expect(frameStates(harness)).toEqual(['authorizing', 'signed-out'])
    expect(harness.handle().closed).toBe(true)
  })
})

describe('AccountService conflict (E17)', () => {
  it('E17: signing in while signed-in throws ACCOUNT_CONFLICT and changes nothing', async () => {
    const harness = await newHarness()
    const state = await signInToAuthorizing(harness)
    await completeSignIn(harness, state)
    await expect(harness.service.signIn()).rejects.toMatchObject({
      name: 'AccountError',
      code: 'ACCOUNT_CONFLICT',
    })
    expect(harness.service.state().state).toBe('signed-in')
    expect(harness.loopback.handles).toHaveLength(1) // no second listener opened
  })
})

describe('AccountService user cancellation at the authorize page (E18)', () => {
  it('E18: error callback with matching state → signed-out, lastErrorCode stays null, 200 page', async () => {
    const harness = await newHarness()
    const state = await signInToAuthorizing(harness)
    harness.handle().emit({ error: 'access_denied', state })
    await vi.waitFor(() => expect(harness.handle().replies).toHaveLength(1))
    expect(harness.service.state()).toEqual({
      state: 'signed-out',
      account: null,
      authorizing: null,
      lastErrorCode: null,
    })
    expect(frameStates(harness)).toEqual(['authorizing', 'signed-out'])
    const [reply] = harness.handle().replies
    expect(reply!.status).toBe(200)
    expect(reply!.html).toContain('已取消登录')
    expect(harness.handle().closed).toBe(true)
  })
})

describe('AccountService state mismatch and exchange failure', () => {
  it('a callback whose state does not match gets 400 and the sign-in keeps waiting', async () => {
    const harness = await newHarness()
    const state = await signInToAuthorizing(harness)
    harness.handle().emit({ code: `ac_${'c'.repeat(43)}`, state: `wrong_${state}` })
    await vi.waitFor(() => expect(harness.handle().replies).toHaveLength(1))
    expect(harness.handle().replies[0]!.status).toBe(400)
    expect(harness.service.state().state).toBe('authorizing') // keeps waiting
    expect(frameStates(harness)).toEqual(['authorizing'])
    await completeSignIn(harness, state, 2) // the next, correct callback still completes
    expect(harness.service.state().state).toBe('signed-in')
  })

  it('a failed token exchange goes to signed-out with the error code as lastErrorCode', async () => {
    const harness = await newHarness()
    harness.client.onExchange(invalidGrant())
    const state = await signInToAuthorizing(harness)
    harness.handle().emit({ code: `ac_${'c'.repeat(43)}`, state })
    await vi.waitFor(() => expect(harness.handle().replies).toHaveLength(1))
    expect(harness.service.state()).toEqual({
      state: 'signed-out',
      account: null,
      authorizing: null,
      lastErrorCode: 'INVALID_GRANT',
    })
    expect(harness.handle().replies[0]!.status).toBe(400)
    expect(harness.credentials.blob).toBeNull() // nothing was saved
    expect(harness.handle().closed).toBe(true)
    assertNoTokens(harness)
  })
})

describe('AccountService sign-out and restart (E19)', () => {
  it('E19: sign-out revokes once, clears credentials; a fresh instance starts signed-out', async () => {
    const harness = await newHarness()
    const state = await signInToAuthorizing(harness)
    await completeSignIn(harness, state)

    const after = await harness.service.signOut()
    expect(after).toEqual({
      state: 'signed-out',
      account: null,
      authorizing: null,
      lastErrorCode: null,
    })
    expect(harness.client.calls.filter((call) => call.method === 'revoke')).toHaveLength(1)
    expect(harness.credentials.blob).toBeNull()
    expect(harness.credentials.cleared).toBe(1)
    expect(frameStates(harness)).toEqual(['authorizing', 'signed-in', 'signed-out'])

    // Rebuild over a fresh (empty) view the way a restart would find the disk.
    const second = await newHarness(null)
    expect(second.service.state()).toEqual({
      state: 'signed-out',
      account: null,
      authorizing: null,
      lastErrorCode: null,
    })
    expect(frameStates(second)).toEqual([]) // no state change on a bare init
  })

  it('a revoke failure only logs one warn and still signs out', async () => {
    const harness = await newHarness(credentialBlob())
    harness.client.onRevoke(cloudUnreachable())
    const after = await harness.service.signOut()
    expect(after.state).toBe('signed-out')
    expect(harness.client.calls.filter((call) => call.method === 'revoke')).toHaveLength(1)
    expect(harness.credentials.blob).toBeNull()
    expect(harness.logger.entries.filter((entry) => entry.level === 'warn')).toHaveLength(1)
    assertNoTokens(harness)
  })

  it('signOut while authorizing cancels the pending sign-in and publishes', async () => {
    const harness = await newHarness()
    await signInToAuthorizing(harness)
    const after = await harness.service.signOut()
    expect(after.state).toBe('signed-out')
    expect(frameStates(harness)).toEqual(['authorizing', 'signed-out'])
    expect(harness.handle().closed).toBe(true)
    expect(harness.client.calls.filter((call) => call.method === 'revoke')).toHaveLength(0)
  })
})

describe('AccountService reconciliation with an unreachable cloud (E20, R16)', () => {
  it('E20: init with credentials answers cached, flips offline on failure, recovers later', async () => {
    // First profile call stays in flight until the test lets it fail, so the
    // cached answer really is observable before the reconciliation turns.
    let failFirstAccount: ((err: Error) => void) | undefined
    const client = new FakeCloudAccountClient(tokenSet(account()))
    client.onAccount(new Promise<Account>((_resolve, reject) => { failFirstAccount = reject }))
    const harness = await newHarnessWithClient(client, false) // keep the run pending
    expect(harness.service.state()).toEqual({
      state: 'signed-in',
      account: account(), // cached profile answered immediately
      authorizing: null,
      lastErrorCode: null,
      offline: false,
    })

    // Background reconciliation hit the dead cloud → offline, frame published.
    const pending = harness.service.reconcile() // merges into the run init() started
    failFirstAccount?.(cloudUnreachable())
    await pending
    expect(harness.service.state().offline).toBe(true)
    expect(frameStates(harness)).toEqual(['signed-in', 'signed-in'])
    assertNoTokens(harness)

    // Cloud is back; the aged token probes as 401 → one refresh, then profile.
    const refreshed = tokenSet(account(), `at_${'d'.repeat(43)}`)
    harness.client.onRefresh(refreshed)
    harness.client.onAccount(unauthorized(), account('Renamed'))
    harness.clock.advance(3_600_000)
    await harness.service.reconcile()
    expect(harness.service.state()).toEqual({
      state: 'signed-in',
      account: account('Renamed'),
      authorizing: null,
      lastErrorCode: null,
      offline: false,
    })
    expect(harness.client.calls.filter((call) => call.method === 'refresh')).toHaveLength(1)
    expect(harness.credentials.blob?.accessToken).toBe(refreshed.accessToken)
    expect(harness.credentials.blob?.account.displayName).toBe('Renamed')
    expect(frameStates(harness)).toEqual(['signed-in', 'signed-in', 'signed-in'])
  })

  it('R16: a 401 on account refreshes once, saves the new tokens and refetches', async () => {
    const client = new FakeCloudAccountClient(tokenSet(account()))
    client.onAccount(unauthorized(), account('Renamed'))
    const refreshed = tokenSet(account(), `at_${'e'.repeat(43)}`)
    client.onRefresh(refreshed)
    const harness = await newHarnessWithClient(client) // flushes the background run
    expect(harness.client.calls.filter((call) => call.method === 'refresh')).toHaveLength(1)
    expect(harness.service.state().account?.displayName).toBe('Renamed')
    expect(harness.service.state().offline).toBe(false)
    expect(harness.credentials.blob?.accessToken).toBe(refreshed.accessToken)
  })

  it('R16: refresh rejected with INVALID_GRANT clears credentials and signs out', async () => {
    const client = new FakeCloudAccountClient(tokenSet(account()))
    client.onAccount(unauthorized())
    client.onRefresh(invalidGrant())
    const harness = await newHarnessWithClient(client)
    expect(harness.service.state()).toEqual({
      state: 'signed-out',
      account: null,
      authorizing: null,
      lastErrorCode: null,
    })
    expect(harness.credentials.blob).toBeNull()
    expect(frameStates(harness)).toEqual(['signed-in', 'signed-out'])
  })

  it('offline with a still-valid token probes via account only — never refresh', async () => {
    const harness = await newHarness()
    const state = await signInToAuthorizing(harness)
    await completeSignIn(harness, state) // token fresh: expiresAt known, > 60 s left
    harness.client.onAccount(cloudUnreachable())
    await harness.service.reconcile()
    expect(harness.service.state().offline).toBe(true)
    expect(harness.client.calls.filter((call) => call.method === 'refresh')).toHaveLength(0)
    harness.client.onAccount(account('Renamed'))
    await harness.service.reconcile()
    expect(harness.service.state()).toEqual({
      state: 'signed-in',
      account: account('Renamed'),
      authorizing: null,
      lastErrorCode: null,
      offline: false,
    })
    expect(harness.client.calls.filter((call) => call.method === 'refresh')).toHaveLength(0)
  })
})

describe('AccountService reconcile margin and merging', () => {
  it('refreshes when the access token has ≤ 60 s left, without a prior failure', async () => {
    const harness = await newHarness()
    const state = await signInToAuthorizing(harness)
    await completeSignIn(harness, state) // tokenExpiresAt = now + 1800 s
    const refreshed = tokenSet(account(), `at_${'f'.repeat(43)}`)
    harness.client.onRefresh(refreshed)
    const accountCallsBefore = harness.client.calls.filter((call) => call.method === 'account').length
    harness.clock.advance(1800_000 - 60_000 + 1) // 59.999 s left → below the margin
    await harness.service.reconcile()
    expect(harness.client.calls.filter((call) => call.method === 'refresh')).toHaveLength(1)
    expect(harness.client.calls.filter((call) => call.method === 'account')).toHaveLength(accountCallsBefore + 1)
    expect(harness.credentials.blob?.accessToken).toBe(refreshed.accessToken)
    expect(harness.service.state().offline).toBe(false)
  })

  it('concurrent reconcile calls share one run', async () => {
    let release: ((value: Account) => void) | undefined
    const client = new FakeCloudAccountClient(tokenSet(account()))
    client.onAccount(new Promise<Account>((resolve) => { release = resolve }))
    const harness = await newHarnessWithClient(client, false) // keep the run pending
    const first = harness.service.reconcile()
    const second = harness.service.reconcile()
    expect(second).toBe(first) // merged into the in-flight run
    release?.(account('Renamed'))
    await first
    expect(harness.service.state().account?.displayName).toBe('Renamed')
  })
})

describe('AccountService cloud unconfigured', () => {
  it('signIn with an empty cloud URL throws UNPROCESSABLE_CLOUD_UNCONFIGURED and stays signed-out', async () => {
    const harness = await newHarness(null, (options) => {
      options.cloud = async () => ({ url: '', allowPrivate: false })
    })
    await expect(harness.service.signIn()).rejects.toMatchObject({
      name: 'AccountError',
      code: 'UNPROCESSABLE_CLOUD_UNCONFIGURED',
    })
    expect(harness.service.state().state).toBe('signed-out')
    expect(harness.loopback.handles).toHaveLength(0) // never opened a listener
  })

  it('AccountError carries its code for the server envelope', () => {
    const error = new AccountError('ACCOUNT_CONFLICT', 'a sign-in is already in progress')
    expect(error.code).toBe('ACCOUNT_CONFLICT')
    expect(error.message).toContain('sign-in')
  })
})

// --- helpers needing the full file context --------------------------------

/** Like newHarness but with a pre-built client so queues are armed pre-init. */
async function newHarnessWithClient(client: FakeCloudAccountClient, flush = true): Promise<Harness> {
  return newHarness(credentialBlob(client.tokenSet), (options) => {
    options.client = client
  }, flush)
}

describe('R22 付费预留 — accessToken 与 entitlements（〔2026-12-13 补 · 付费预留〕）', () => {
  it('accessToken answers the cached device token while signed in and null when signed out', async () => {
    const h = await newHarness()
    expect(await h.service.accessToken()).toBeNull()
    await completeSignIn(h, await signInToAuthorizing(h))
    expect(h.service.state().state).toBe('signed-in')
    expect(await h.service.accessToken()).toBe(`at_${'a'.repeat(43)}`)
    await h.service.signOut()
    expect(await h.service.accessToken()).toBeNull()
  })

  it('entitlements answers the cloud list; UNAUTHORIZED refreshes once and retries; other refusals answer null with a warn', async () => {
    const h = await newHarness()
    await completeSignIn(h, await signInToAuthorizing(h))
    h.client.onEntitlements({ items: [{ packageId: 'app.infinia.paid', expiresAt: null, source: 'grant' }], nextCursor: null })
    expect(await h.service.entitlements()).toEqual({
      items: [{ packageId: 'app.infinia.paid', expiresAt: null, source: 'grant' }],
      nextCursor: null,
    })

    // One 401: refresh, then retry with the new token.
    h.client.onEntitlements(unauthorized())
    h.client.onEntitlements({ items: [], nextCursor: null })
    expect(await h.service.entitlements()).toEqual({ items: [], nextCursor: null })

    // A transport failure answers null, logs a warn, and does not touch the session.
    h.client.onEntitlements(cloudUnreachable())
    expect(await h.service.entitlements()).toBeNull()
    expect(h.logger.entries.some((entry) => entry.level === 'warn' && entry.message.includes('entitlements'))).toBe(true)
    expect(h.service.state().state).toBe('signed-in')
  })

  it('entitlements is null while signed out', async () => {
    const h = await newHarness()
    await h.service.signOut()
    expect(await h.service.entitlements()).toBeNull()
  })
})
