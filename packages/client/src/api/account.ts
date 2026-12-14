import { AccountStateSchema, type AccountState } from '@infinia/v2-protocol'

import { fetchResource, type ApiContext, type RequestOptions } from './http.js'

/**
 * Account routes (specs/account 接口表「本地宿主」, 4 routes). Every answer is
 * the app's whole view of the account: one `AccountState` positioned on the
 * S-24 state machine. The sign-in route answers 202, but its body is still an
 * `AccountState` — the new `authorizing` node carrying the `authorizeUrl` the
 * renderer opens in the system browser; tokens never reach the client.
 */
export interface AccountApi {
  /** GET /api/v1/account → AccountState. */
  get(options?: RequestOptions): Promise<AccountState>
  /** POST /api/v1/account/sign-in → 202 AccountState (`authorizing`, with `authorizeUrl`). */
  signIn(options?: RequestOptions): Promise<AccountState>
  /** POST /api/v1/account/sign-in/cancel → 200 AccountState. */
  cancelSignIn(options?: RequestOptions): Promise<AccountState>
  /** POST /api/v1/account/sign-out → 200 AccountState (`signed-out`). */
  signOut(options?: RequestOptions): Promise<AccountState>
}

export function createAccountApi(ctx: ApiContext): AccountApi {
  return {
    /** GET /account — the current state. */
    get(options: RequestOptions = {}): Promise<AccountState> {
      return fetchResource(ctx, AccountStateSchema, 'GET', '/api/v1/account', {}, options.signal)
    },

    /** POST /account/sign-in — a second concurrent attempt is 409 ACCOUNT_CONFLICT. */
    signIn(options: RequestOptions = {}): Promise<AccountState> {
      return fetchResource(
        ctx,
        AccountStateSchema,
        'POST',
        '/api/v1/account/sign-in',
        {},
        options.signal,
      )
    },

    /** POST /account/sign-in/cancel — back to `signed-out`. */
    cancelSignIn(options: RequestOptions = {}): Promise<AccountState> {
      return fetchResource(
        ctx,
        AccountStateSchema,
        'POST',
        '/api/v1/account/sign-in/cancel',
        {},
        options.signal,
      )
    },

    /** POST /account/sign-out — the closing state. */
    signOut(options: RequestOptions = {}): Promise<AccountState> {
      return fetchResource(
        ctx,
        AccountStateSchema,
        'POST',
        '/api/v1/account/sign-out',
        {},
        options.signal,
      )
    },
  }
}
