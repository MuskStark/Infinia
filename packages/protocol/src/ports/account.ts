import type { Account, EntitlementList, TokenSet } from '../http/account.js'

/**
 * Account ports (specs/account S-24) — the local app's side. The account
 * service in `packages/agent/src/account` never opens a socket or a file by
 * itself: the loopback callback listener, the credential file, the calls to
 * the cloud API and the guarded HTTP transport all arrive through these.
 * Implementations live in `packages/adapters/src/account` and
 * `packages/adapters/src/store`.
 */

/** What the local host keeps on disk for a signed-in account (S-24 R14). */
export interface CredentialBlob {
  version: 1
  cloudUrl: string
  accessToken: string
  refreshToken: string
  account: Account
}

/** The encrypted credentials file under `<dataDir>/account/`. */
export interface CredentialStore {
  load(): Promise<CredentialBlob | null>
  save(blob: CredentialBlob): Promise<void>
  clear(): Promise<void>
}

/** One request the browser (or anything else) made to the loopback callback. */
export interface LoopbackCallback {
  query: { code?: string; error?: string; state?: string }
  /** Answer that browser once; later calls for the same request are no-ops. */
  reply(status: number, html: string): void
}

export interface LoopbackHandle {
  /** `http://127.0.0.1:<port>/account/callback`. */
  redirectUri: string
  /** Registers the handler for every callback request until `close()`. */
  onCallback(handler: (callback: LoopbackCallback) => void): void
  close(): Promise<void>
}

/** Opens a throwaway HTTP listener bound to `127.0.0.1` on a random port. */
export interface LoopbackListener {
  open(): Promise<LoopbackHandle>
}

/**
 * The four cloud calls sign-in needs. A transport failure rejects with an
 * `Error` whose `code` is `'CLOUD_UNREACHABLE'`; a refusal by the cloud
 * rejects with an `Error` whose `code` is the cloud's error code
 * (`INVALID_GRANT`, `UNAUTHORIZED`, …) and whose `status` is the HTTP status.
 */
export interface CloudAccountClient {
  exchangeCode(
    input: { code: string; codeVerifier: string; redirectUri: string; deviceName: string },
    signal?: AbortSignal,
  ): Promise<TokenSet>
  refresh(refreshToken: string, signal?: AbortSignal): Promise<TokenSet>
  /** Best effort; the cloud answers 204 whether or not the token was known. */
  revoke(refreshToken: string, signal?: AbortSignal): Promise<void>
  account(accessToken: string, signal?: AbortSignal): Promise<Account>
  /**
   * The signed-in account's own store entitlements (specs/account R22, paid
   * reservation): `GET /api/v1/account/entitlements` over the same rules as
   * `account` — a refusal rejects with the cloud's error `code`.
   */
  entitlements(accessToken: string, signal?: AbortSignal): Promise<EntitlementList>
}
