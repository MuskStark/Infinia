import {
  AccountSchema,
  OAuthRedirectSchema,
  ResetRequestBodySchema,
  SignInBodySchema,
  SignUpBodySchema,
  type Account,
  type OAuthAuthorizeBody,
  type OAuthDenyBody,
  type OAuthRedirect,
  type ResetConfirmBody,
  type ResetRequestBody,
  type SignInBody,
  type SignUpBody,
  type VerificationConfirmBody,
} from '@infinia/v2-protocol'

import { ApiError, api, errorFieldOf } from '../../lib/api.js'

/*
 * The portal's own calls (specs/website R26; specs/account S-24): same-origin
 * POSTs over the shared `api.post`, whose answers are validated against the
 * protocol (`Account`, `OAuthRedirect`). A refusal comes back as an
 * {@link AuthApiError}, which also names the body field the server flagged
 * (`details.path`) so the forms can put an `INVALID_BODY` under that field.
 */

/** An `ApiError` that also knows which body field the server flagged. */
export class AuthApiError extends ApiError {
  /** The envelope's `details.path`, or null when the error is not about a field. */
  readonly field: string | null

  constructor(status: number, code: string, message: string, field: string | null) {
    super(status, code, message, field === null ? undefined : { path: field })
    this.field = field
  }
}

async function post(url: string, body: unknown): Promise<unknown> {
  try {
    return await api.post(url, body)
  } catch (error) {
    if (error instanceof ApiError) throw new AuthApiError(error.status, error.code, error.message, errorFieldOf(error))
    throw error
  }
}

/** The request body failed its protocol schema before it was ever sent. */
function bodyError(error: { issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey> }> }): AuthApiError {
  const path = error.issues[0]?.path[0]
  return new AuthApiError(400, 'INVALID_BODY', 'request body failed the protocol schema', typeof path === 'string' ? path : null)
}

async function postAccount(url: string, body: unknown): Promise<Account> {
  const parsed = AccountSchema.safeParse(await post(url, body))
  if (!parsed.success) throw new AuthApiError(200, 'INVALID_RESPONSE', 'response failed the protocol schema', null)
  return parsed.data
}

async function postRedirect(url: string, body: unknown): Promise<OAuthRedirect> {
  const parsed = OAuthRedirectSchema.safeParse(await post(url, body))
  if (!parsed.success) throw new AuthApiError(200, 'INVALID_RESPONSE', 'response failed the protocol schema', null)
  return parsed.data
}

/** `POST /api/v1/auth/sign-up` → `201 Account` plus the portal cookie (specs/account). */
export async function signUp(input: SignUpBody): Promise<Account> {
  const parsed = SignUpBodySchema.safeParse(input)
  if (!parsed.success) throw bodyError(parsed.error)
  return postAccount('/api/v1/auth/sign-up', parsed.data)
}

/** `POST /api/v1/auth/sign-in` → `200 Account` plus the portal cookie. */
export async function signIn(input: SignInBody): Promise<Account> {
  const parsed = SignInBodySchema.safeParse(input)
  if (!parsed.success) throw bodyError(parsed.error)
  return postAccount('/api/v1/auth/sign-in', parsed.data)
}

/** `POST /api/v1/auth/verification/confirm` `{token}` → `200 Account`. */
export function confirmVerification(input: VerificationConfirmBody): Promise<Account> {
  return postAccount('/api/v1/auth/verification/confirm', input)
}

/** `POST /api/v1/auth/reset/request` `{email}` → `202`, whichever account exists. */
export async function requestReset(input: ResetRequestBody): Promise<void> {
  const parsed = ResetRequestBodySchema.safeParse(input)
  if (!parsed.success) throw bodyError(parsed.error)
  await post('/api/v1/auth/reset/request', parsed.data)
}

/**
 * `POST /api/v1/auth/reset/confirm` `{token, password}` → `204`. The body is
 * sent as it is: a token that is truncated or otherwise malformed is the
 * server's verdict (`INVALID_TOKEN`), not a client-side rejection.
 */
export function resetPassword(input: ResetConfirmBody): Promise<void> {
  return post('/api/v1/auth/reset/confirm', input).then(() => undefined)
}

/** `POST /api/v1/oauth/authorize` `{redirectUri, codeChallenge, state}` → `200 {redirectTo}`. */
export function authorize(input: OAuthAuthorizeBody): Promise<OAuthRedirect> {
  return postRedirect('/api/v1/oauth/authorize', input)
}

/** `POST /api/v1/oauth/authorize/deny` `{redirectUri, state}` → `200 {redirectTo}`. */
export function denyAuthorization(input: OAuthDenyBody): Promise<OAuthRedirect> {
  return postRedirect('/api/v1/oauth/authorize/deny', input)
}
