import type { AccountServiceOptions, CloudEndpoint } from './service.js'
import { AccountService } from './service.js'
import { FakeClock, FakeLogger } from '@infinia/v2-protocol'
import { expect, vi } from 'vitest'
import type {
  Account,
  CloudAccountClient,
  CredentialBlob,
  CredentialStore,
  EntitlementList,
  LoopbackCallback,
  LoopbackHandle,
  LoopbackListener,
  TokenSet,
} from '@infinia/v2-protocol'
import type { ByteSource, Event } from '@infinia/v2-protocol'

/**
 * In-memory fakes for the account service's three I/O seams (specs/account
 * S-24). Outcomes are scripted per call by queueing values — or `Error`s,
 * which are thrown once — before the service runs; everything the service
 * did is recorded for assertions.
 */

export class FakeCredentialStore implements CredentialStore {
  blob: CredentialBlob | null
  readonly saved: CredentialBlob[] = []
  cleared = 0

  constructor(seed: CredentialBlob | null = null) {
    this.blob = seed
  }
  async load(): Promise<CredentialBlob | null> {
    return this.blob
  }
  async save(blob: CredentialBlob): Promise<void> {
    this.saved.push(blob)
    this.blob = blob
  }
  async clear(): Promise<void> {
    this.cleared += 1
    this.blob = null
  }
}

type Outcome<T> = T | Error

/** Recorded cloud calls: the method name and its (first) argument each. */
export class FakeCloudAccountClient implements CloudAccountClient {
  readonly calls: Array<{ method: 'exchangeCode' | 'refresh' | 'revoke' | 'account' | 'entitlements'; detail: unknown }> = []
  readonly exchangeOutcomes: Outcome<TokenSet>[] = []
  readonly refreshOutcomes: Outcome<TokenSet>[] = []
  readonly revokeOutcomes: Outcome<void>[] = []
  readonly accountOutcomes: Array<Outcome<Account> | Promise<Account>> = []
  readonly entitlementOutcomes: Array<Outcome<EntitlementList> | Promise<EntitlementList>> = []

  constructor(readonly tokenSet: TokenSet, private readonly fallbackAccount: Account = tokenSet.account) {}

  /** Queue the next outcomes; a queued `Error` is thrown once, in order. */
  onExchange(...outcomes: Outcome<TokenSet>[]): void {
    this.exchangeOutcomes.push(...outcomes)
  }
  onRefresh(...outcomes: Outcome<TokenSet>[]): void {
    this.refreshOutcomes.push(...outcomes)
  }
  onRevoke(...outcomes: Outcome<void>[]): void {
    this.revokeOutcomes.push(...outcomes)
  }
  onAccount(...outcomes: Array<Outcome<Account> | Promise<Account>>): void {
    this.accountOutcomes.push(...outcomes)
  }
  /** Queue the entitlements answers; default is an empty list. */
  onEntitlements(...outcomes: Array<Outcome<EntitlementList> | Promise<EntitlementList>>): void {
    this.entitlementOutcomes.push(...outcomes)
  }

  private pull<T>(queue: Outcome<T>[]): T | undefined {
    const outcome = queue.shift()
    if (outcome instanceof Error) throw outcome
    return outcome
  }
  async exchangeCode(input: { code: string; codeVerifier: string; redirectUri: string; deviceName: string }): Promise<TokenSet> {
    this.calls.push({ method: 'exchangeCode', detail: input })
    return this.pull(this.exchangeOutcomes) ?? this.tokenSet
  }
  async refresh(refreshToken: string): Promise<TokenSet> {
    this.calls.push({ method: 'refresh', detail: refreshToken })
    return this.pull(this.refreshOutcomes) ?? this.tokenSet
  }
  async revoke(refreshToken: string): Promise<void> {
    this.calls.push({ method: 'revoke', detail: refreshToken })
    this.pull(this.revokeOutcomes)
  }
  async account(accessToken: string): Promise<Account> {
    this.calls.push({ method: 'account', detail: accessToken })
    return (await this.pull(this.accountOutcomes)) ?? this.fallbackAccount
  }
  async entitlements(accessToken: string): Promise<EntitlementList> {
    this.calls.push({ method: 'entitlements', detail: accessToken })
    return (await this.pull(this.entitlementOutcomes)) ?? { items: [], nextCursor: null }
  }
}

/** Recorded replies; `emit` fires the registered handler once per request. */
export class FakeLoopbackHandle implements LoopbackHandle {
  readonly redirectUri: string
  closed = false
  readonly replies: Array<{ status: number; html: string }> = []
  /** Reply/close ordering, for the R18 补 rule (the page precedes the close). */
  readonly events: Array<'reply' | 'close'> = []
  private handler: ((callback: LoopbackCallback) => void) | null = null

  constructor(port: number) {
    this.redirectUri = `http://127.0.0.1:${port}/account/callback`
  }
  onCallback(handler: (callback: LoopbackCallback) => void): void {
    this.handler = handler
  }
  async close(): Promise<void> {
    this.closed = true
    this.events.push('close')
    this.handler = null
  }
  /** Test-side trigger: one browser request hitting the callback endpoint. */
  emit(query: LoopbackCallback['query']): void {
    if (this.closed || this.handler === null) return
    this.handler({
      query,
      reply: (status, html) => {
        this.events.push('reply')
        this.replies.push({ status, html })
      },
    })
  }
}

export class FakeLoopbackListener implements LoopbackListener {
  readonly handles: FakeLoopbackHandle[] = []
  async open(): Promise<LoopbackHandle> {
    const handle = new FakeLoopbackHandle(52341 + this.handles.length)
    this.handles.push(handle)
    return handle
  }
}


/** The cloud origin the harness's service talks to (the tests never dial it). */
const CLOUD_URL = 'https://cloud.example.test'

/** The signed-in fixture account the harness's token set opens. */
function harnessAccount(displayName = 'Me'): Account {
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

function harnessTokenSet(account: Account, accessToken = `at_${'a'.repeat(43)}`): TokenSet {
  return {
    accessToken,
    refreshToken: `rt_${'b'.repeat(43)}`,
    expiresIn: 1800,
    refreshExpiresIn: 2592000,
    account,
  }
}

/** Deterministic ByteSource; the exact values never matter to the service. */
const random: ByteSource = {
  bytes(count: number): Uint8Array {
    const out = new Uint8Array(count)
    for (let i = 0; i < count; i += 1) out[i] = (i * 13 + 5) % 256
    return out
  },
}

// --- the shared sign-in harness of the service tests ------------------------

export interface Harness {
  service: AccountService
  client: FakeCloudAccountClient
  credentials: FakeCredentialStore
  loopback: FakeLoopbackListener
  clock: FakeClock
  logger: FakeLogger
  frames: Event[]
  handle(): FakeLoopbackHandle
}

export async function newHarness(
  seed: CredentialBlob | null = null,
  configure?: (options: AccountServiceOptions) => void,
  flush = true,
): Promise<Harness> {
  const client = new FakeCloudAccountClient(harnessTokenSet(harnessAccount()))
  const credentials = new FakeCredentialStore(seed)
  const loopback = new FakeLoopbackListener()
  const clock = new FakeClock(1_000_000)
  const logger = new FakeLogger()
  const frames: Event[] = []
  const options: AccountServiceOptions = {
    cloud: async (): Promise<CloudEndpoint> => ({ url: CLOUD_URL, allowPrivate: true }),
    client,
    credentials,
    loopback,
    random,
    clock,
    logger,
    deviceName: 'Infinia · macOS',
    publish: (event) => frames.push(event),
  }
  configure?.(options)
  const service = new AccountService(options)
  await service.init()
  if (flush) await service.reconcile() // flush the reconciliation init() started
  const handle = (): FakeLoopbackHandle => {
    const found = loopback.handles[loopback.handles.length - 1]
    if (!found) throw new Error('no loopback handle open')
    return found
  }
  return { service, client: options.client as FakeCloudAccountClient, credentials, loopback, clock, logger, frames, handle }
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
