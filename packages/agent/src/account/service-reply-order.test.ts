import { describe, expect, it, vi } from 'vitest'

import { FakeClock, FakeLogger } from '@infinia/v2-protocol'
import type { Account, ByteSource, Event, TokenSet } from '@infinia/v2-protocol'

import { AccountService } from './service.js'
import type { AccountServiceOptions, CloudEndpoint } from './service.js'
import {
  FakeCloudAccountClient,
  FakeCredentialStore,
  FakeLoopbackHandle,
  FakeLoopbackListener,
} from './testing.js'

/**
 * Reply-before-close ordering of the sign-in round trip (specs/account R18
 * 补 · 三端联调): the R18 page must reach the caller before the loopback
 * listener closes. The real listener is a server — closing it around the
 * reply cut the browser's connection and the page never arrived (found by
 * scripts/e2e-cloud.mjs, where the callback fetch died mid-response). The
 * state-machine tests live in service.test.ts; this file only pins the
 * ordering on all three callback paths.
 */

const CLOUD_URL = 'https://cloud.example.test'

const coded = (code: string): Error => Object.assign(new Error(`${code.toLowerCase()} failure`), { code })

/** The one account the fake client answers with; the fields never matter here. */
function account(): Account {
  return {
    id: 'acc_0123456789ab',
    email: 'me@example.com',
    displayName: 'Me',
    avatarUrl: null,
    emailVerified: true,
    isPublisher: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  }
}

function tokenSet(): TokenSet {
  return { accessToken: `at_${'a'.repeat(43)}`, refreshToken: `rt_${'b'.repeat(43)}`, expiresIn: 1800, refreshExpiresIn: 2592000, account: account() }
}

/** Deterministic ByteSource; the exact values never matter to the service. */
const random: ByteSource = {
  bytes(count: number): Uint8Array {
    const out = new Uint8Array(count)
    for (let i = 0; i < count; i += 1) out[i] = (i * 13 + 5) % 256
    return out
  },
}

async function newHarness(): Promise<{
  service: AccountService
  client: FakeCloudAccountClient
  handle(): FakeLoopbackHandle
}> {
  const client = new FakeCloudAccountClient(tokenSet())
  const clock = new FakeClock(1_000_000)
  const logger = new FakeLogger()
  const loopback = new FakeLoopbackListener()
  const frames: Event[] = []
  const options: AccountServiceOptions = {
    cloud: async (): Promise<CloudEndpoint> => ({ url: CLOUD_URL, allowPrivate: true }),
    client,
    credentials: new FakeCredentialStore(null),
    loopback,
    random,
    clock,
    logger,
    deviceName: 'Infinia · macOS',
    publish: (event) => frames.push(event),
  }
  const service = new AccountService(options)
  await service.init()
  return {
    service,
    client,
    handle: () => {
      const found = loopback.handles[loopback.handles.length - 1]
      if (!found) throw new Error('no loopback handle open')
      return found
    },
  }
}

/** Drives sign-in up to `authorizing` and returns the browser-facing state. */
async function signInToAuthorizing(harness: Awaited<ReturnType<typeof newHarness>>): Promise<string> {
  const state = await harness.service.signIn()
  expect(state.state).toBe('authorizing')
  expect(state.authorizing).not.toBeNull()
  return new URL(state.authorizing!.authorizeUrl).searchParams.get('state')!
}

describe('AccountService reply-before-close ordering (R18 补 · 三端联调)', () => {
  it('the exchange success replies, then closes the listener', async () => {
    const harness = await newHarness()
    const state = await signInToAuthorizing(harness)
    harness.handle().emit({ code: `ac_${'c'.repeat(43)}`, state })
    await vi.waitFor(() => expect(harness.handle().replies).toHaveLength(1))
    expect(harness.handle().events).toEqual(['reply', 'close'])
    expect(harness.service.state().state).toBe('signed-in')
  })

  it('the user cancellation replies, then closes the listener', async () => {
    const harness = await newHarness()
    const state = await signInToAuthorizing(harness)
    harness.handle().emit({ error: 'access_denied', state })
    await vi.waitFor(() => expect(harness.handle().replies).toHaveLength(1))
    expect(harness.handle().events).toEqual(['reply', 'close'])
    expect(harness.service.state().state).toBe('signed-out')
  })

  it('a failed exchange replies its 400 page, then closes the listener', async () => {
    const harness = await newHarness()
    harness.client.onExchange(coded('INVALID_GRANT'))
    const state = await signInToAuthorizing(harness)
    harness.handle().emit({ code: `ac_${'c'.repeat(43)}`, state })
    await vi.waitFor(() => expect(harness.handle().replies).toHaveLength(1))
    expect(harness.handle().events).toEqual(['reply', 'close'])
    expect(harness.service.state()).toMatchObject({ state: 'signed-out', lastErrorCode: 'INVALID_GRANT' })
  })
})
