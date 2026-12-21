/**
 * Account field validation and server-config building (specs/mail R1, R5):
 * the pure rules behind `account_save` and the connection tests. One typed
 * result per check — either the normalized fields or the failing field path
 * with a stable code — and the `MailServerConfig` the transport port expects
 * (timeout in milliseconds, decrypted credential supplied by the caller).
 * The engine knows no ports and no storage; the adapters layer turns a
 * failing check into its `INVALID_ARGUMENTS` answer.
 */

import type { MailSecurity, MailServerConfig } from '@infinia/v2-protocol'

/** The security values the spec allows (R1). Re-exported for convenience. */
export const ACCOUNT_SECURITIES: readonly MailSecurity[] = ['plain', 'starttls', 'ssl']

/** One server's connection facts without the credential (R1). */
export interface AccountServerFields {
  host: string
  port: number
  security: MailSecurity
  timeoutSeconds: number
  skipCertVerify: boolean
}

/** The validated account fields, ready to persist (the adapters add the sealed password). */
export interface NormalizedAccountFields {
  displayName: string
  email: string
  smtp: AccountServerFields
  /** `null` = IMAP not configured (R1: blank IMAP host means unconfigured). */
  imap: AccountServerFields | null
}

/**
 * The raw fields an `account_save` call carries before validation. The
 * optional fields admit `undefined` explicitly so a handler can pass the
 * tool's raw (possibly absent) arguments straight through under
 * `exactOptionalPropertyTypes`.
 */
export interface AccountFieldsInput {
  displayName: string
  email: string
  smtpHost: string
  smtpPort: number
  smtpSecurity: MailSecurity
  smtpTimeoutSeconds?: number | undefined
  smtpSkipCertVerify?: boolean | undefined
  imapHost?: string | undefined
  imapPort?: number | undefined
  imapSecurity?: MailSecurity | undefined
  imapSkipCertVerify?: boolean | undefined
}

/** Stable code of one failing field (R1). */
export type AccountFieldCode =
  | 'FIELD_REQUIRED'
  | 'INVALID_EMAIL'
  | 'INVALID_PORT'
  | 'INVALID_SECURITY'
  | 'INVALID_TIMEOUT'

/** One failing field: its argument path, the code and an English message. */
export interface AccountFieldProblem {
  field: string
  code: AccountFieldCode
  message: string
}

export type AccountFieldCheck =
  | { ok: true; fields: NormalizedAccountFields }
  | { ok: false; problem: AccountFieldProblem }

function problem(field: string, code: AccountFieldCode, message: string): AccountFieldCheck {
  return { ok: false, problem: { field, code, message } }
}

function isSecurity(value: unknown): value is MailSecurity {
  return typeof value === 'string' && (ACCOUNT_SECURITIES as readonly string[]).includes(value)
}

function isPort(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 65535
}

/**
 * Validates the R1 fields of one account: `displayName` / `email` /
 * `smtpHost` / `smtpSecurity` required, the email trimmed, lowercased and
 * containing `@`, the SMTP port 1–65535, the timeout 5–600 s defaulting to
 * 30, and the optional IMAP card (a blank host means "not configured").
 */
export function validateAccountFields(input: AccountFieldsInput): AccountFieldCheck {
  const displayName = input.displayName.trim()
  if (displayName === '') return problem('displayName', 'FIELD_REQUIRED', "'displayName' is required")

  const email = input.email.trim().toLowerCase()
  if (email === '') return problem('email', 'FIELD_REQUIRED', "'email' is required")
  if (!email.includes('@')) return problem('email', 'INVALID_EMAIL', "'email' must contain '@'")

  const smtpHost = input.smtpHost.trim()
  if (smtpHost === '') return problem('smtpHost', 'FIELD_REQUIRED', "'smtpHost' is required")
  if (!isPort(input.smtpPort)) {
    return problem('smtpPort', 'INVALID_PORT', "'smtpPort' must be an integer between 1 and 65535")
  }
  if (!isSecurity(input.smtpSecurity)) {
    return problem('smtpSecurity', 'INVALID_SECURITY', "'smtpSecurity' must be one of plain, starttls, ssl")
  }
  const timeoutSeconds = input.smtpTimeoutSeconds ?? 30
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 5 || timeoutSeconds > 600) {
    return problem('smtpTimeoutSeconds', 'INVALID_TIMEOUT', "'smtpTimeoutSeconds' must be between 5 and 600")
  }

  const smtp: AccountServerFields = {
    host: smtpHost,
    port: input.smtpPort,
    security: input.smtpSecurity,
    timeoutSeconds,
    skipCertVerify: input.smtpSkipCertVerify ?? false,
  }

  const imapHost = (input.imapHost ?? '').trim()
  if (imapHost === '') return { ok: true, fields: { displayName, email, smtp, imap: null } }

  if (!isPort(input.imapPort)) {
    return problem('imapPort', 'INVALID_PORT', "'imapPort' must be an integer between 1 and 65535")
  }
  const imapSecurity = input.imapSecurity ?? 'ssl'
  if (!isSecurity(imapSecurity)) {
    return problem('imapSecurity', 'INVALID_SECURITY', "'imapSecurity' must be one of plain, starttls, ssl")
  }
  const imap: AccountServerFields = {
    host: imapHost,
    port: input.imapPort,
    security: imapSecurity,
    timeoutSeconds,
    skipCertVerify: input.imapSkipCertVerify ?? false,
  }
  return { ok: true, fields: { displayName, email, smtp, imap } }
}

/**
 * The transport config for one validated server card (R5): the timeout in
 * milliseconds, the account email as the auth user and the already-decrypted
 * password supplied by the caller — the engine never sees a `SecretPort`.
 */
export function accountServerConfig(
  fields: AccountServerFields,
  email: string,
  password: string,
): MailServerConfig {
  return {
    host: fields.host,
    port: fields.port,
    security: fields.security,
    timeoutMs: fields.timeoutSeconds * 1000,
    skipCertVerify: fields.skipCertVerify,
    auth: { user: email, pass: password },
  }
}
