import {
  DisplayNameSchema,
  EmailSchema,
  LoopbackRedirectSchema,
  PasswordSchema,
  type ResetRequestBody,
  type SignInBody,
  type SignUpBody,
} from '@infinia/v2-protocol'

import type { Messages } from '../../i18n/index.js'

/*
 * Pure helpers of the account portal (specs/website R14, R19 and the
 * 状态机 section): field validation with the protocol's own schemas, the
 * authorization request read from the address bar, and the safe `return_to`
 * of the sign-in round trip. The pages only call these.
 */

/** The fields the portal forms validate. */
export type AuthField = 'email' | 'displayName' | 'password' | 'confirm'

/** The client id of the desktop app (specs/account R7) — the only one served. */
export const DESKTOP_CLIENT_ID = 'infinia-desktop'

/** A field is either accepted (with its normalised value) or rejected with a message key. */
export type FieldCheck = { ok: true; value: string } | { ok: false; key: keyof Messages }

/** A form's per-field message keys, absent for valid fields. */
export type FieldErrors = Partial<Record<AuthField, keyof Messages>>

/** Email: required and email-shaped; the value comes back trimmed and lower-cased. */
export function checkEmail(raw: string): FieldCheck {
  const trimmed = raw.trim()
  if (trimmed === '') return { ok: false, key: 'auth.field.emailRequired' }
  const parsed = EmailSchema.safeParse(trimmed)
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, key: 'auth.field.emailInvalid' }
}

/** Password: required, 8–128 characters, never trimmed (specs/account R1). */
export function checkPassword(raw: string): FieldCheck {
  if (raw === '') return { ok: false, key: 'auth.field.passwordRequired' }
  const parsed = PasswordSchema.safeParse(raw)
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, key: 'auth.field.passwordLength' }
}

/** Display name: 1–32 characters once trimmed. */
export function checkDisplayName(raw: string): FieldCheck {
  const parsed = DisplayNameSchema.safeParse(raw)
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, key: 'auth.field.displayNameLength' }
}

export interface SignUpForm {
  email: string
  displayName: string
  password: string
  confirm: string
}

export interface SignInForm {
  email: string
  password: string
}

/** Validates the sign-up form; an empty display name stays absent from the body. */
export function parseSignUp(form: SignUpForm): { ok: true; body: SignUpBody } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {}
  const email = checkEmail(form.email)
  if (!email.ok) errors.email = email.key
  const password = checkPassword(form.password)
  if (!password.ok) errors.password = password.key
  if (form.password !== form.confirm) errors.confirm = 'auth.field.confirmMismatch'
  let displayName: string | undefined
  if (form.displayName.trim() !== '') {
    const name = checkDisplayName(form.displayName)
    if (!name.ok) errors.displayName = name.key
    else displayName = name.value
  }
  if (email.ok && password.ok && Object.keys(errors).length === 0) {
    return {
      ok: true,
      body: { email: email.value, password: password.value, ...(displayName === undefined ? {} : { displayName }) },
    }
  }
  return { ok: false, errors }
}

/** Validates the sign-in form. */
export function parseSignIn(form: SignInForm): { ok: true; body: SignInBody } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {}
  const email = checkEmail(form.email)
  if (!email.ok) errors.email = email.key
  const password = checkPassword(form.password)
  if (!password.ok) errors.password = password.key
  if (email.ok && password.ok) return { ok: true, body: { email: email.value, password: password.value } }
  return { ok: false, errors }
}

/** Validates a new password and its confirmation (the reset form). */
export function parseNewPassword(form: { password: string; confirm: string }): { ok: true; password: string } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {}
  const password = checkPassword(form.password)
  if (!password.ok) errors.password = password.key
  if (form.password !== form.confirm) errors.confirm = 'auth.field.confirmMismatch'
  if (password.ok && Object.keys(errors).length === 0) return { ok: true, password: password.value }
  return { ok: false, errors }
}

/** Validates the forgot form (the email only). */
export function parseResetRequest(form: { email: string }): { ok: true; body: ResetRequestBody } | { ok: false; errors: FieldErrors } {
  const email = checkEmail(form.email)
  if (!email.ok) return { ok: false, errors: { email: email.key } }
  return { ok: true, body: { email: email.value } }
}

export interface AuthorizeRequest {
  redirectUri: string
  codeChallenge: string
  state: string
}

export type AuthorizeRequestResult = { ok: true; request: AuthorizeRequest } | { ok: false }

/**
 * Reads the desktop app's authorization request from the address bar (R19):
 * every parameter present, the built-in desktop client, a loopback
 * `redirect_uri`. The challenge and state shapes are left to the server —
 * E10 exercises the page with short sample values.
 */
export function readAuthorizeRequest(query: URLSearchParams): AuthorizeRequestResult {
  const clientId = query.get('client_id')
  const redirectUri = query.get('redirect_uri')
  const codeChallenge = query.get('code_challenge')
  const state = query.get('state')
  if (clientId === null || clientId === '') return { ok: false }
  if (redirectUri === null || redirectUri === '') return { ok: false }
  if (codeChallenge === null || codeChallenge === '') return { ok: false }
  if (state === null || state === '') return { ok: false }
  if (clientId !== DESKTOP_CLIENT_ID) return { ok: false }
  if (!LoopbackRedirectSchema.safeParse(redirectUri).success) return { ok: false }
  return { ok: true, request: { redirectUri, codeChallenge, state } }
}

/**
 * Where a finished sign-in goes (状态机): a same-site `return_to`, else the
 * account center. `//host` would leave the site, so it counts as absent.
 */
export function returnToPath(raw: string | null): string {
  return raw !== null && raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/\\') ? raw : '/account'
}

/** True when the server's `details.path` names one of the form's fields. */
export function isAuthField(field: string): field is AuthField {
  return field === 'email' || field === 'displayName' || field === 'password' || field === 'confirm'
}

/** The message a field shows when the server flags it. */
export const SERVER_FIELD_MESSAGE: Record<AuthField, keyof Messages> = {
  email: 'auth.field.emailInvalid',
  displayName: 'auth.field.displayNameLength',
  password: 'auth.field.passwordLength',
  confirm: 'auth.field.confirmMismatch',
}

/** A field-error map with exactly one entry. */
export function singleFieldError(field: AuthField, key: keyof Messages): FieldErrors {
  const errors: FieldErrors = {}
  errors[field] = key
  return errors
}

/** Hands the browser the redirect address the server produced (R19). A seam so tests can observe it. */
export function redirectTo(url: string): void {
  window.location.assign(url)
}
