import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createFileCredentialStore } from '@infinia/v2-adapters'
import { AccountService, FakeCloudAccountClient, FakeLoopbackListener } from '@infinia/v2-agent'
import type { ResolvedStoreSource } from '@infinia/v2-agent'
import type { Account, TokenSet } from '@infinia/v2-protocol'
import { FakeLogger } from '@infinia/v2-protocol'
import { InMemoryEventBus } from '@infinia/v2-server'
import { afterAll, describe, expect, it } from 'vitest'

import { compose } from './compose.js'
import { composeAccount } from './compose/account.js'
import { createSystemClock } from './ports/clock.js'

/**
 * Account wiring (card R10.19, specs/account S-24): the service starts
 * signed-out on a fresh data directory, refuses sign-in while the cloud
 * origin is unconfigured (the pre-launch state), completes a loopback
 * sign-in into the REAL credential files under `<dataDir>/account`, and the
 * routes through the real composition root answer the same way. The cloud
 * client and the loopback listener are the domain's fakes — the wiring under
 * test is the composition, not the I/O.
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-account-'))

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

const ACCOUNT: Account = {
  id: 'acc_0123456789ab',
  email: 'me@example.com',
  displayName: 'Me',
  avatarUrl: null,
  emailVerified: true,
  isPublisher: false,
  createdAt: '2026-12-12T00:00:00.000Z',
}

const TOKEN_SET: TokenSet = {
  accessToken: 'at_aaa',
  refreshToken: 'rt_bbb',
  expiresIn: 1800,
  refreshExpiresIn: 2_592_000,
  account: ACCOUNT,
}

/** The shared source configuration as a stand-in for the store config source. */
function fakeSource(url: string): { resolve(): Promise<ResolvedStoreSource> } {
  return {
    resolve: async () => ({ url, keys: {}, allowPrivate: true, configured: url !== '' }),
  }
}

function wiredAccount(
  dataDir: string,
  url: string,
  overrides: { client?: FakeCloudAccountClient; loopback?: FakeLoopbackListener } = {},
): { account: AccountService; init: Promise<void>; bus: InMemoryEventBus; loopback: FakeLoopbackListener; client: FakeCloudAccountClient } {
  const bus = new InMemoryEventBus()
  const loopback = overrides.loopback ?? new FakeLoopbackListener()
  const client = overrides.client ?? new FakeCloudAccountClient(TOKEN_SET)
  const { account, init } = composeAccount({
    dataDir,
    clock: createSystemClock(),
    logger: new FakeLogger(),
    bus,
    source: fakeSource(url),
    client,
    loopback,
  })
  return { account, init: init.then(() => undefined), bus, loopback, client }
}

describe('composeAccount — the pre-launch unconfigured state', () => {
  it('starts signed-out and refuses sign-in with UNPROCESSABLE_CLOUD_UNCONFIGURED without opening a listener', async () => {
    const dataDir = freshDir('unconfigured')
    const loopback = new FakeLoopbackListener()
    const client = new FakeCloudAccountClient(TOKEN_SET)
    const { account } = wiredAccount(dataDir, '', { loopback, client })
    await account.init()
    expect(account.state()).toEqual({ state: 'signed-out', account: null, authorizing: null, lastErrorCode: null })
    await expect(account.signIn()).rejects.toMatchObject({ name: 'AccountError', code: 'UNPROCESSABLE_CLOUD_UNCONFIGURED' })
    // Still signed-out, still nothing listening, no cloud call attempted.
    expect(account.state().state).toBe('signed-out')
    expect(loopback.handles).toHaveLength(0)
    expect(client.calls).toHaveLength(0)
  })
})

describe('composeAccount — a completed sign-in lands in the data directory (R14)', () => {
  it('writes the encrypted credential pair under <dataDir>/account and publishes global frames', async () => {
    const dataDir = freshDir('credentials')
    const { account, bus, loopback } = wiredAccount(dataDir, 'http://127.0.0.1:24180')
    const frames: Array<{ type: string; sessionId: string }> = []
    bus.subscribe((event) => frames.push({ type: event.type, sessionId: event.sessionId }))

    await account.init()
    const authorizing = await account.signIn()
    expect(authorizing.state).toBe('authorizing')
    const handle = loopback.handles[0]
    expect(handle).toBeDefined()
    // The authorize URL names the loopback redirect and carries the state the
    // callback must echo (S-24 R18); echo it to complete the round-trip.
    const state = new URL(authorizing.authorizing?.authorizeUrl ?? '').searchParams.get('state') ?? ''
    handle?.emit({ code: 'ac_1', state })
    await waitFor(() => account.state().state === 'signed-in', 'the completed sign-in')

    expect(account.state()).toMatchObject({ state: 'signed-in', authorizing: null, lastErrorCode: null })
    expect(account.state().account).toMatchObject({ id: ACCOUNT.id })
    expect(existsSync(join(dataDir, 'account', 'credentials.json'))).toBe(true)
    expect(existsSync(join(dataDir, 'account', '.key'))).toBe(true)
    // `account.updated` rides the global stream (sessionId ''), one frame per
    // state change (signed-out → authorizing → signed-in).
    const updated = frames.filter((frame) => frame.type === 'account.updated')
    expect(updated.length).toBeGreaterThanOrEqual(2)
    for (const frame of updated) expect(frame.sessionId).toBe('')

    // Sign-out clears the files again (E19's storage half).
    await account.signOut()
    expect(account.state().state).toBe('signed-out')
    expect(existsSync(join(dataDir, 'account', 'credentials.json'))).toBe(false)
    expect(existsSync(join(dataDir, 'account', '.key'))).toBe(false)
  })

  it('dispose closes the pending sign-in listener', async () => {
    const dataDir = freshDir('dispose')
    const { account, loopback } = wiredAccount(dataDir, 'http://127.0.0.1:24180')
    await account.init()
    await account.signIn()
    const handle = loopback.handles[0]
    expect(handle).toBeDefined()
    await account.dispose()
    expect(handle?.closed).toBe(true)
  })

  it('init restores a saved sign-in from the credential files and marks an unreachable cloud offline (R16/E20)', async () => {
    const dataDir = freshDir('restore')
    // Seed the real credential files the way a previous run left them.
    await createFileCredentialStore(join(dataDir, 'account')).save({
      version: 1,
      cloudUrl: 'http://127.0.0.1:24180',
      accessToken: 'at_old',
      refreshToken: 'rt_old',
      account: ACCOUNT,
    })
    const client = new FakeCloudAccountClient(TOKEN_SET)
    client.onAccount(Object.assign(new Error('CLOUD_UNREACHABLE: down'), { code: 'CLOUD_UNREACHABLE' }))
    const { account, init } = wiredAccount(dataDir, 'http://127.0.0.1:24180', { client })
    // composeAccount already ran init exactly once; its background reconcile
    // consumes the queued refusal (a second run would succeed and clear the
    // flag), so only that run's outcome may be read.
    await init
    await waitFor(() => account.state().offline === true, 'the offline flag')
    expect(account.state()).toMatchObject({ state: 'signed-in', offline: true })
    expect(account.state().account).toMatchObject({ id: ACCOUNT.id })
  })
})

describe('compose — the account routes through the real composition root', () => {
  it('answers 200 signed-out and refuses sign-in with 422 while the cloud is unconfigured', async () => {
    const composed = compose({
      cloudDefaults: { url: '', storeKey: '', allowPrivate: false },
      env: { INFINIA_TOKEN: 't0k3n' },
      dataDir: join(root, `app-${Math.random().toString(36).slice(2, 8)}`),
    })
    try {
      const auth = { authorization: `Bearer ${composed.token}` }
      const state = await composed.app.inject({ method: 'GET', url: '/api/v1/account', headers: auth })
      expect(state.statusCode).toBe(200)
      expect(state.json()).toEqual({ state: 'signed-out', account: null, authorizing: null, lastErrorCode: null })

      const signIn = await composed.app.inject({ method: 'POST', url: '/api/v1/account/sign-in', headers: auth })
      expect(signIn.statusCode).toBe(422)
      expect(signIn.json().error.code).toBe('UNPROCESSABLE_CLOUD_UNCONFIGURED')

      const cancel = await composed.app.inject({ method: 'POST', url: '/api/v1/account/sign-in/cancel', headers: auth })
      expect(cancel.statusCode).toBe(200)
      const signOut = await composed.app.inject({ method: 'POST', url: '/api/v1/account/sign-out', headers: auth })
      expect(signOut.statusCode).toBe(200)
      expect(signOut.json().state).toBe('signed-out')
    } finally {
      composed.close()
    }
  })

  it('recomposition on the same data directory keeps the account unsigned-in (no credentials, no crash)', async () => {
    const dataDir = join(root, `restart-${Math.random().toString(36).slice(2, 8)}`)
    const first = compose({ env: { INFINIA_TOKEN: 't0k3n' }, dataDir })
    first.close()
    const second = compose({ env: { INFINIA_TOKEN: 't0k3n' }, dataDir })
    try {
      await second.accountInit
      const state = await second.app.inject({
        method: 'GET',
        url: '/api/v1/account',
        headers: { authorization: `Bearer ${second.token}` },
      })
      expect(state.statusCode).toBe(200)
      expect(state.json().state).toBe('signed-out')
    } finally {
      second.close()
    }
  })
})

function freshDir(label: string): string {
  return join(root, `${label}-${Math.random().toString(36).slice(2, 8)}`)
}

/** Polls until `check` holds or the deadline passes (exchange + file writes). */
async function waitFor(check: () => boolean, label: string, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (check()) return
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}
