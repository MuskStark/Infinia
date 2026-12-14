import type {
  Account,
  AccountState,
  ByteSource,
  CloudAccountClient,
  CredentialBlob,
  CredentialStore,
  Clock,
  ClockTimer,
  EntitlementList,
  Event,
  LoopbackCallback,
  LoopbackHandle,
  LoopbackListener,
  Logger,
  TokenSet,
} from '@infinia/v2-protocol'

import { cancelledPageHtml, errorPageHtml, successPageHtml } from './callback-page.js'
import { AccountError } from './errors.js'
import { makePkce, randomState } from './pkce.js'

/**
 * The local account state machine (specs/account S-24「本地账号状态」, R15–R18):
 * `signed-out → authorizing → signed-in` via a loopback browser round-trip
 * with OAuth authorization-code + PKCE. Pure core — sockets, files and HTTP
 * arrive through the injected ports; every state change publishes one
 * `account.updated` frame. Tokens never enter the state or the log (R17).
 */

/** The cloud origin every account request goes to (S-24 R15). */
export interface CloudEndpoint {
  url: string
  allowPrivate: boolean
}

/** S-24: the authorization wait gives up after five minutes. */
export const DEFAULT_AUTHORIZING_TIMEOUT_MS = 300_000

/** Reconcile refreshes proactively when an access token has this much left. */
const RECONCILE_REFRESH_MARGIN_MS = 60_000

export interface AccountServiceOptions {
  /** Resolved fresh on every use — the user may change the setting anytime. */
  cloud: () => Promise<CloudEndpoint>
  client: CloudAccountClient
  credentials: CredentialStore
  loopback: LoopbackListener
  random: ByteSource
  clock: Clock
  logger: Logger
  deviceName: string
  /** Global-frame publisher (the composition root wires the event bus). */
  publish?: (event: Event) => void
  authorizingTimeoutMs?: number // defaults to DEFAULT_AUTHORIZING_TIMEOUT_MS
}

/** One in-flight sign-in: loopback handle, PKCE pairing, timeout. */
interface PendingSignIn {
  handle: LoopbackHandle
  timer: ClockTimer
  codeVerifier: string
  state: string
  cloudUrl: string
  accepted: boolean // a matching callback was accepted; later ones get 400 (R18)
}

/** The error `code` the ports contract puts on rejections; never a token. */
function errorCodeOf(err: unknown): string {
  const code = typeof err === 'object' && err !== null ? (err as { code?: unknown }).code : undefined
  return typeof code === 'string' && code !== '' ? code : 'UNKNOWN'
}

/** S-24「资源形状」: `{cloud}/authorize?…&scope=account`, params encoded. */
function buildAuthorizeUrl(cloudUrl: string, redirectUri: string, codeChallenge: string, state: string): string {
  const q = encodeURIComponent
  const query = `response_type=code&client_id=infinia-desktop&redirect_uri=${q(redirectUri)}` +
    `&code_challenge=${q(codeChallenge)}&code_challenge_method=S256&state=${q(state)}&scope=account`
  return `${cloudUrl}/authorize?${query}`
}

export class AccountService {
  private readonly options: AccountServiceOptions
  private current: AccountState = { state: 'signed-out', account: null, authorizing: null, lastErrorCode: null }
  private cached: CredentialBlob | null = null
  /** `clock.now()` when the in-memory access token expires; null after a restart. */
  private tokenExpiresAt: number | null = null
  private pending: PendingSignIn | null = null
  private eventSeq = 0
  private reconcileRun: Promise<void> | null = null

  constructor(options: AccountServiceOptions) {
    this.options = options
  }

  /** R16: start from the credentials file, then reconcile in the background. */
  async init(): Promise<AccountState> {
    const blob = await this.options.credentials.load()
    if (blob === null) {
      this.applyState(this.signedOutState())
      return this.current
    }
    this.cached = blob
    this.applyState(this.signedInState(blob.account, false))
    void this.reconcile()
    return this.current
  }

  state(): AccountState { return this.current }

  /** signed-out → authorizing: open the loopback, build the authorize URL. */
  async signIn(): Promise<AccountState> {
    if (this.current.state !== 'signed-out') {
      throw new AccountError('ACCOUNT_CONFLICT', 'an account is signed in or a sign-in is already in progress')
    }
    const endpoint = await this.options.cloud()
    if (endpoint.url === '') {
      throw new AccountError('UNPROCESSABLE_CLOUD_UNCONFIGURED', 'the cloud service origin is not configured')
    }
    const handle = await this.options.loopback.open()
    const { codeVerifier, codeChallenge } = await makePkce(this.options.random)
    const state = randomState(this.options.random)
    const timeoutMs = this.options.authorizingTimeoutMs ?? DEFAULT_AUTHORIZING_TIMEOUT_MS
    const timer = this.options.clock.setTimeout(() => this.expireSignIn(), timeoutMs)
    this.pending = { handle, timer, codeVerifier, state, cloudUrl: endpoint.url, accepted: false }
    handle.onCallback((callback) => {
      void this.onCallback(callback).catch((err) => this.options.logger.error('account callback crashed', { code: errorCodeOf(err) }))
    })
    this.applyState(this.authorizingState(buildAuthorizeUrl(endpoint.url, handle.redirectUri, codeChallenge, state)))
    return this.current
  }

  async cancelSignIn(): Promise<AccountState> {
    if (this.current.state !== 'authorizing') return this.current
    this.finishAsSignedOut()
    return this.current
  }

  /** Best-effort revoke, then clear the credentials and go signed-out. */
  async signOut(): Promise<AccountState> {
    if (this.current.state === 'authorizing') {
      this.finishAsSignedOut() // no credentials exist yet: cancel the pending sign-in
      return this.current
    }
    const blob = this.cached
    if (blob === null) return this.current
    try {
      await this.options.client.revoke(blob.refreshToken)
    } catch (err) {
      this.options.logger.warn('account revoke failed', { code: errorCodeOf(err) })
    }
    await this.clearCredentials()
    this.applyState(this.signedOutState())
    return this.current
  }

  /** R16/E20: probe-then-refresh reconciliation while signed in; calls merge. */
  reconcile(): Promise<void> {
    if (this.reconcileRun === null) {
      this.reconcileRun = this.runReconcile()
        .catch((err) => this.options.logger.error('account reconciliation crashed', { code: errorCodeOf(err) }))
        .finally(() => { this.reconcileRun = null })
    }
    return this.reconcileRun
  }

  async dispose(): Promise<void> { this.completePending() }

  /**
   * R22 〔2026-12-13 补 · 付费预留〕: the device access token for the
   * in-process store service (the paid download of specs/store R27). A
   * surely-stale token refreshes first; signed-out (or a failed refresh)
   * answers `null`, which makes the store's paid download anonymous. The
   * token never crosses a route body — R17 is untouched.
   */
  async accessToken(): Promise<string | null> {
    const blob = this.cached
    if (blob === null || this.current.state !== 'signed-in') return null
    const stale =
      this.tokenExpiresAt !== null && this.tokenExpiresAt - this.options.clock.now() <= RECONCILE_REFRESH_MARGIN_MS
    if (stale) {
      const refreshed = await this.refreshCredentials(blob)
      if (refreshed !== null) return refreshed.accessToken
    }
    return blob.accessToken
  }

  /**
   * R22: the signed-in account's own store entitlements (specs/store R27),
   * or `null` when signed out, offline, or the cloud refuses. One
   * refresh-once-on-401 retry, same shape as the R16 reconciliation; a
   * failure logs a warn and returns `null` — callers treat the evidence as
   * unavailable, never as "not entitled" (the download guard decides that).
   */
  async entitlements(): Promise<EntitlementList | null> {
    const token = await this.accessToken()
    if (token === null) return null
    try {
      return await this.options.client.entitlements(token)
    } catch (err) {
      if (errorCodeOf(err) !== 'UNAUTHORIZED') {
        this.options.logger.warn('account entitlements read failed', { code: errorCodeOf(err) })
        return null
      }
      const blob = this.cached
      if (blob === null) return null
      const refreshed = await this.refreshCredentials(blob)
      if (refreshed === null) return null
      try {
        return await this.options.client.entitlements(refreshed.accessToken)
      } catch (retry) {
        this.options.logger.warn('account entitlements read failed after refresh', { code: errorCodeOf(retry) })
        return null
      }
    }
  }

  private async onCallback(callback: LoopbackCallback): Promise<void> {
    const pending = this.pending
    if (pending === null || pending.accepted) {
      callback.reply(400, errorPageHtml('no sign-in awaiting this callback'))
      return
    }
    // A mismatched callback must not kill the sign-in: answer 400, keep waiting.
    if (callback.query.state !== pending.state) { callback.reply(400, errorPageHtml('state mismatch')); return }
    const { error, code } = callback.query
    if (error !== undefined) {
      // Deny on the authorize page (E18): a cancellation, not a recorded error.
      // The page goes out before the listener closes (specs/account R18 补 ·
      // 三端联调): closing first cut the browser's connection mid-reply.
      pending.accepted = true
      callback.reply(200, cancelledPageHtml())
      this.finishAsSignedOut()
      return
    }
    if (code === undefined) { callback.reply(400, errorPageHtml('missing code parameter')); return }
    pending.accepted = true
    await this.exchangeAuthorizationCode(callback, code)
  }

  private async exchangeAuthorizationCode(callback: LoopbackCallback, authCode: string): Promise<void> {
    const pending = this.pending
    if (pending === null) return
    try {
      const tokens = await this.options.client.exchangeCode({
        code: authCode, codeVerifier: pending.codeVerifier, redirectUri: pending.handle.redirectUri,
        deviceName: this.options.deviceName,
      })
      const blob: CredentialBlob = { version: 1, cloudUrl: pending.cloudUrl, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, account: tokens.account }
      await this.saveCredentials(blob, tokens.expiresIn)
      this.applyState(this.signedInState(tokens.account, false))
      // Reply first, close after (specs/account R18 补 · 三端联调): the close
      // used to run before the reply and truncate it on the real socket.
      callback.reply(200, successPageHtml())
      this.completePending()
      void this.reconcile() // background profile refresh (R16); each turn publishes
    } catch (err) {
      const code = errorCodeOf(err)
      callback.reply(400, errorPageHtml(code))
      this.finishAsSignedOut(code)
    }
  }

  private expireSignIn(): void {
    if (this.pending !== null && !this.pending.accepted) this.finishAsSignedOut()
  }

  /** Close the listener and disarm the timer for the in-flight sign-in. */
  private completePending(): void {
    const pending = this.pending
    this.pending = null
    if (pending === null) return
    this.options.clock.clearTimeout(pending.timer)
    void pending.handle.close().catch(() => { /* the throwaway listener is already gone */ })
  }

  /** Land the pending sign-in on signed-out, preserving lastErrorCode. */
  private finishAsSignedOut(lastErrorCode?: string): void {
    this.completePending()
    this.applyState(this.signedOutState(lastErrorCode))
  }

  private async runReconcile(): Promise<void> {
    const start = this.cached
    if (start === null || this.current.state !== 'signed-in') return
    // Probe first (a side-effect-free GET doubles as the reachability check);
    // refresh ahead of time only when the local token is surely stale. An
    // offline flag alone must not trigger a refresh: if the previous refresh
    // reached the cloud but its response was lost, retrying with the stored
    // token is a replay and kills the whole device session (S-24 rotation).
    const expired = this.tokenExpiresAt !== null && this.tokenExpiresAt - this.options.clock.now() <= RECONCILE_REFRESH_MARGIN_MS
    let blob = start
    let refreshedOnce = false
    if (expired) {
      const refreshed = await this.refreshCredentials(blob)
      if (refreshed === null) return
      blob = refreshed
      refreshedOnce = true
    }
    try {
      await this.updateProfile(blob, await this.options.client.account(blob.accessToken))
      return
    } catch (err) {
      if (refreshedOnce || errorCodeOf(err) !== 'UNAUTHORIZED') { this.reconcileFailure(err); return }
    }
    const refreshed = await this.refreshCredentials(blob)
    if (refreshed === null) return
    try {
      await this.updateProfile(refreshed, await this.options.client.account(refreshed.accessToken))
    } catch (err) {
      this.reconcileFailure(err)
    }
  }

  /** Refresh once; `null` means the caller should stop (state already applied). */
  private async refreshCredentials(blob: CredentialBlob): Promise<CredentialBlob | null> {
    let tokens: TokenSet
    try {
      tokens = await this.options.client.refresh(blob.refreshToken)
    } catch (err) {
      const code = errorCodeOf(err)
      if (code === 'INVALID_GRANT') {
        await this.clearCredentials()
        this.applyState(this.signedOutState())
        return null
      }
      if (code === 'CLOUD_UNREACHABLE') this.goOffline()
      else this.options.logger.warn('account refresh failed', { code })
      return null
    }
    const next: CredentialBlob = { version: 1, cloudUrl: blob.cloudUrl, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, account: tokens.account }
    await this.saveCredentials(next, tokens.expiresIn)
    return next
  }

  private async updateProfile(blob: CredentialBlob, profile: Account): Promise<void> {
    const next: CredentialBlob = { ...blob, account: profile }
    if (JSON.stringify(profile) !== JSON.stringify(blob.account)) await this.options.credentials.save(next)
    this.cached = next
    this.applyState(this.signedInState(profile, false))
  }

  private reconcileFailure(err: unknown): void {
    if (errorCodeOf(err) === 'CLOUD_UNREACHABLE') this.goOffline()
    else this.options.logger.warn('account reconciliation failed', { code: errorCodeOf(err) })
  }

  /** signed-in + `offline: true`; a frame only when the flag actually turns. */
  private goOffline(): void {
    const blob = this.cached
    if (blob === null || this.current.offline === true) return
    this.applyState(this.signedInState(blob.account, true))
  }

  private async saveCredentials(blob: CredentialBlob, expiresIn: number): Promise<void> {
    await this.options.credentials.save(blob)
    this.cached = blob
    this.tokenExpiresAt = this.options.clock.now() + expiresIn * 1000
  }

  private async clearCredentials(): Promise<void> {
    await this.options.credentials.clear()
    this.cached = null
    this.tokenExpiresAt = null
  }

  private signedOutState(lastErrorCode: string | null = this.current.lastErrorCode): AccountState {
    return { state: 'signed-out', account: null, authorizing: null, lastErrorCode }
  }

  private authorizingState(authorizeUrl: string): AccountState {
    const startedAt = new Date(this.options.clock.now()).toISOString()
    return { state: 'authorizing', account: null, authorizing: { authorizeUrl, startedAt }, lastErrorCode: this.current.lastErrorCode }
  }

  private signedInState(account: Account, offline: boolean): AccountState {
    return { state: 'signed-in', account, authorizing: null, lastErrorCode: null, offline }
  }

  /** Publishes `account.updated` — only when the observable state changed. */
  private applyState(next: AccountState): void {
    if (JSON.stringify(next) === JSON.stringify(this.current)) return
    this.current = next
    this.eventSeq += 1
    const event: Event = {
      seq: this.eventSeq, ts: new Date(this.options.clock.now()).toISOString(),
      sessionId: '', turnId: null, type: 'account.updated', payload: next,
    }
    this.options.publish?.(event)
  }
}
