import {
  type Account,
  type ByteSource,
  type Clock,
  type CloudStore,
  type Device,
  JsonValueSchema,
  type Mailer,
  type PasswordHasher,
  PasswordBodySchema,
  ResetConfirmBodySchema,
  ResetRequestBodySchema,
  SignInBodySchema,
  SignUpBodySchema,
  UpdateAccountBodySchema,
  VerificationConfirmBodySchema,
} from '@infinia/v2-protocol'
import { z } from 'zod'

import { accountRowOf, listAccountDevices, requirePortalAccount, revokeAccountDevice } from './account-sessions.js'
import { AuditLog } from './audit.js'
import { CloudError } from './errors.js'
import { newAccountId } from './ids.js'
import { resetMail, verificationMail } from './mail-templates.js'
import { type Mutex } from './mutex.js'
import { type RateLimiter, throttleOf } from './rate-limiter.js'
import {
  AccountRowSchema,
  type AccountRow,
  ACCOUNTS,
  EMAIL_TOKENS,
  EmailTokenRowSchema,
  type EmailTokenRow,
  readRow,
  toAccount,
} from './rows.js'
import { closePortalSession, openPortalSession, portalAccountOf, revokeDevices, revokePortalSessions } from './sessions.js'
import { digestOf, mintToken } from './tokens.js'

/** Lifetimes of the one-time mail tokens (specs/account R9). */
export const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000
export const RESET_TOKEN_TTL_MS = 30 * 60 * 1000

/** A fixed input so a sign-in for an unknown email still runs one hash (R21). */
const DECOY_PASSWORD = 'infinia decoy password for uniform sign-in timing 0123456789'

/**
 * Everything the account service needs from the outside (card R10.11): all
 * effects arrive through the ports; the service itself does no I/O.
 */
export interface AccountServiceOptions {
  store: CloudStore
  hasher: PasswordHasher
  mailer: Mailer
  bytes: ByteSource
  limiter: RateLimiter
  audit: AuditLog
  clock: Clock
  mutex: Mutex
  /** The public origin, e.g. `https://infinia.app`; every mail link starts with it. */
  publicUrl: string
  /**
   * Whether sign-up marks the account verified when no mail service is
   * configured (R13's development convenience). Default `true`; a public
   * deployment confirmed with `--allow-unverified` passes `false` so
   * publisher enrolment stays closed
   * (〔2026-12-13 补 · 代码审查〕, specs/account R13 补).
   */
  autoVerifyWithoutMail?: boolean
}

type EmailTokenKind = 'verify' | 'reset'

/**
 * The account domain service (specs/account S-24, card R10.11): sign-up and
 * sign-in with the throttles and the uniform timing of R3/R4/R21, the portal
 * session of R5, the verification and reset mails of R13, the profile and
 * publisher rules of R2/R12 and the device list of R10. Every refusal is a
 * `CloudError` the HTTP host translates.
 */
export class AccountService {
  private readonly store: CloudStore
  private readonly hasher: PasswordHasher
  private readonly mailer: Mailer
  private readonly bytes: ByteSource
  private readonly limiter: RateLimiter
  private readonly audit: AuditLog
  private readonly clock: Clock
  private readonly mutex: Mutex
  private readonly publicUrl: string
  /** Started once at construction; awaited on the unknown-email sign-in path. */
  private readonly decoyHash: Promise<string>
  private readonly autoVerifyWithoutMail: boolean

  constructor(options: AccountServiceOptions) {
    this.store = options.store
    this.hasher = options.hasher
    this.mailer = options.mailer
    this.bytes = options.bytes
    this.limiter = options.limiter
    this.audit = options.audit
    this.clock = options.clock
    this.mutex = options.mutex
    this.publicUrl = options.publicUrl
    this.autoVerifyWithoutMail = options.autoVerifyWithoutMail ?? true
    this.decoyHash = options.hasher.hash(DECOY_PASSWORD)
  }

  /** Creates the account (R1–R3, R13) and opens its first portal session (R5). */
  async signUp(input: { body: unknown; ip: string }): Promise<{ account: Account; portalToken: string }> {
    const refused = throttleOf(this.limiter.hit('accountMail', input.ip))
    if (refused !== null) throw refused
    const body = parseBody(SignUpBodySchema, input.body)
    if (body.password === body.email) {
      throw new CloudError('INVALID_BODY', 'the password must differ from the email address', {
        details: { path: 'password' },
      })
    }
    const now = this.clock.now()
    const id = newAccountId(this.bytes)
    const row = AccountRowSchema.parse({
      id,
      email: body.email,
      passwordHash: await this.hasher.hash(body.password),
      displayName: body.displayName ?? defaultDisplayName(body.email),
      avatarUrl: null,
      emailVerified: !this.mailer.configured && this.autoVerifyWithoutMail,
      isAdmin: false,
      isPublisher: false,
      createdAt: new Date(now).toISOString(),
    })
    if (!(await this.store.insert(ACCOUNTS, body.email, JsonValueSchema.parse(row), id))) {
      throw new CloudError('EMAIL_CONFLICT', 'an account with this email already exists')
    }
    await this.audit.record({ action: 'sign_up', accountId: id, ip: input.ip })
    const portalToken = await openPortalSession(this.store, this.bytes, id, now)
    return { account: toAccount(row), portalToken }
  }

  /** Signs in with the R4 throttles; unknown email and wrong password read the same (R3, R21). */
  async signIn(input: { body: unknown; ip: string }): Promise<{ account: Account; portalToken: string }> {
    // 〔2026-12-29 补 · 安全审查〕(specs/account R4 补): the per-address budget
    // is charged before the body is parsed, so a malformed body cannot come
    // for free — signUp already charged first; signIn now does too.
    const refused = throttleOf(this.limiter.hit('signIn', input.ip))
    if (refused !== null) throw refused
    const body = parseBody(SignInBodySchema, input.body)
    const failureKey = `${input.ip}|${body.email}`
    const exhausted = throttleOf(this.limiter.peek('signInFailure', failureKey))
    if (exhausted !== null) throw exhausted
    const row = await readRow(this.store, ACCOUNTS, body.email, AccountRowSchema)
    // One hash verification either way: the timing cannot tell the two apart.
    const stored = row === null ? await this.decoyHash : row.passwordHash
    const verified = await this.hasher.verify(body.password, stored)
    if (row === null || !verified) {
      await this.audit.record({ action: 'sign_in_failed', accountId: row?.id ?? null, ip: input.ip })
      this.limiter.hit('signInFailure', failureKey)
      throw new CloudError('INVALID_CREDENTIALS', 'the email or the password is wrong')
    }
    await this.audit.record({ action: 'sign_in', accountId: row.id, ip: input.ip })
    const portalToken = await openPortalSession(this.store, this.bytes, row.id, this.clock.now())
    return { account: toAccount(row), portalToken }
  }

  /** Closes the portal session; an unknown or stale token is not an error (R5). */
  async signOut(sessionToken: string | null): Promise<void> {
    const accountId = await portalAccountOf(this.store, sessionToken, this.clock.now())
    await closePortalSession(this.store, sessionToken)
    if (accountId !== null) await this.audit.record({ action: 'sign_out', accountId, ip: '' })
  }

  /** The signed-in account of the website, or `null` (the `GET /auth/session` body). */
  async sessionAccount(sessionToken: string | null): Promise<Account | null> {
    const accountId = await portalAccountOf(this.store, sessionToken, this.clock.now())
    if (accountId === null) return null
    const row = await accountRowOf(this.store, accountId)
    return row === null ? null : toAccount(row)
  }

  /** Refuses unless a live portal session backs the call (the host's guard, E22). */
  async requireSession(
    sessionToken: string | null,
  ): Promise<{ account: Account; row: AccountRow; digest: string }> {
    return requirePortalAccount(this.store, this.clock, sessionToken)
  }

  /** Mails a one-time verification token; an earlier one stops working (R9, R13). */
  async requestVerification(sessionToken: string | null): Promise<void> {
    const { row } = await requirePortalAccount(this.store, this.clock, sessionToken)
    // E8: an account that auto-verified because no mail is configured still
    // reads as "mail unconfigured", so this check runs before the verified one.
    if (!this.mailer.configured) throw new CloudError('UNPROCESSABLE_MAIL_UNCONFIGURED', 'no mail service is configured')
    if (row.emailVerified) throw new CloudError('UNPROCESSABLE_EMAIL_VERIFIED', 'the email address is already verified')
    // 〔2026-12-29 补 · 安全审查〕(specs/account R9 补): revoke-then-insert is
    // one unit inside the process mutex, like every other issuance path — two
    // concurrent requests leave exactly one live token. The mail send stays
    // outside the lock.
    const token = await this.mutex.run(async () => {
      await revokeEmailTokens(this.store, row.id, 'verify')
      return insertEmailToken(this.store, this.bytes, 'verify', row.id, VERIFY_TOKEN_TTL_MS, this.clock.now())
    })
    try {
      await this.mailer.send(verificationMail(row.email, `${this.publicUrl}/auth/verify?token=${token}`))
    } catch {
      await this.store.delete(EMAIL_TOKENS, await digestOf(token))
      throw new CloudError('UPSTREAM_MAIL_FAILED', 'the mail service refused the message')
    }
  }

  /** Consumes the verification token once and marks the email verified (R13). */
  async confirmVerification(body: unknown): Promise<Account> {
    const { token } = parseBody(VerificationConfirmBodySchema, body)
    const consumed = await consumeEmailToken(this.store, token, 'verify', this.clock.now())
    const row = await this.mutateAccount(consumed.accountId, (current) => ({ ...current, emailVerified: true }))
    await this.audit.record({ action: 'email_verified', accountId: row.id, ip: '' })
    return toAccount(row)
  }

  /** Mails a reset token when — and only when — the account exists (R3, R13). */
  async requestReset(input: { body: unknown; ip: string }): Promise<void> {
    // 〔2026-12-29 补 · 安全审查〕(specs/account R4 补): the budget is charged
    // before the body is parsed — and even when no mailer is configured — so
    // a malformed or futile request cannot come for free.
    const refused = throttleOf(this.limiter.hit('accountMail', input.ip))
    if (refused !== null) throw refused
    const body = parseBody(ResetRequestBodySchema, input.body)
    if (!this.mailer.configured) throw new CloudError('UNPROCESSABLE_MAIL_UNCONFIGURED', 'no mail service is configured')
    const row = await readRow(this.store, ACCOUNTS, body.email, AccountRowSchema)
    if (row === null) return
    // 〔2026-12-29 补 · 安全审查〕(specs/account R9 补): revoke-then-insert is
    // one unit inside the process mutex; two concurrent reset requests leave
    // exactly one live token. The mail send stays outside the lock.
    const token = await this.mutex.run(async () => {
      await revokeEmailTokens(this.store, row.id, 'reset')
      return insertEmailToken(this.store, this.bytes, 'reset', row.id, RESET_TOKEN_TTL_MS, this.clock.now())
    })
    try {
      await this.mailer.send(resetMail(row.email, `${this.publicUrl}/auth/reset?token=${token}`))
    } catch {
      await this.store.delete(EMAIL_TOKENS, await digestOf(token))
      throw new CloudError('UPSTREAM_MAIL_FAILED', 'the mail service refused the message')
    }
    await this.audit.record({ action: 'password_reset_requested', accountId: row.id, ip: input.ip })
  }

  /** Consumes the reset token, sets the new password and voids every session (R11, R13). */
  async confirmReset(body: unknown): Promise<void> {
    const parsed = parseBody(ResetConfirmBodySchema, body)
    const now = this.clock.now()
    const consumed = await consumeEmailToken(this.store, parsed.token, 'reset', now)
    const current = await accountRowOf(this.store, consumed.accountId)
    if (current === null) throw new CloudError('INVALID_TOKEN', 'the token names no account')
    if (parsed.password === current.email) {
      throw new CloudError('INVALID_PASSWORD', 'the new password must differ from the email address')
    }
    const passwordHash = await this.hasher.hash(parsed.password)
    await this.mutateAccount(consumed.accountId, (row) => ({ ...row, passwordHash }))
    await revokeDevices(this.store, consumed.accountId, now, this.clock)
    await revokePortalSessions(this.store, consumed.accountId)
    await this.audit.record({ action: 'password_reset', accountId: consumed.accountId, ip: '' })
  }

  /** Changes the password and keeps only the calling portal session alive (R11). */
  async changePassword(input: { sessionToken: string | null; body: unknown }): Promise<void> {
    const { row, digest } = await requirePortalAccount(this.store, this.clock, input.sessionToken)
    const body = parseBody(PasswordBodySchema, input.body)
    if (!(await this.hasher.verify(body.currentPassword, row.passwordHash))) {
      throw new CloudError('INVALID_CREDENTIALS', 'the current password is wrong')
    }
    if (body.newPassword === row.email) {
      throw new CloudError('INVALID_PASSWORD', 'the new password must differ from the email address')
    }
    const passwordHash = await this.hasher.hash(body.newPassword)
    await this.mutateAccount(row.id, (current) => ({ ...current, passwordHash }))
    await revokeDevices(this.store, row.id, this.clock.now(), this.clock)
    await revokePortalSessions(this.store, row.id, digest)
    await this.audit.record({ action: 'password_changed', accountId: row.id, ip: '' })
  }

  /** Updates the profile fields the body carries (R2); an empty avatar is null. */
  async updateAccount(input: { sessionToken: string | null; body: unknown }): Promise<Account> {
    const { row } = await requirePortalAccount(this.store, this.clock, input.sessionToken)
    const body = parseBody(UpdateAccountBodySchema, input.body)
    const updated = await this.mutateAccount(row.id, (current) => ({
      ...current,
      displayName: body.displayName ?? current.displayName,
      avatarUrl: body.avatarUrl === undefined ? current.avatarUrl : body.avatarUrl === '' ? null : body.avatarUrl,
    }))
    return toAccount(updated)
  }

  /** Enrols the verified account as a publisher; idempotent (R12). */
  async enrolPublisher(sessionToken: string | null): Promise<Account> {
    const { row } = await requirePortalAccount(this.store, this.clock, sessionToken)
    if (!row.emailVerified) {
      throw new CloudError('UNPROCESSABLE_EMAIL_UNVERIFIED', 'the email address must be verified before enrolling as a publisher')
    }
    if (row.isPublisher) return toAccount(row)
    const updated = await this.mutateAccount(row.id, (current) => ({ ...current, isPublisher: true }))
    await this.audit.record({ action: 'publisher_enrolled', accountId: row.id, ip: '' })
    return toAccount(updated)
  }

  /** The account's live device sessions, oldest first, none marked current (R10). */
  async listDevices(sessionToken: string | null): Promise<Device[]> {
    const { row } = await requirePortalAccount(this.store, this.clock, sessionToken)
    return listAccountDevices(this.store, row.id, this.clock.now())
  }

  /** Revokes one device session of the account; repeats and repeats are harmless (R10). */
  async revokeDevice(input: { sessionToken: string | null; deviceId: string }): Promise<void> {
    const { row } = await requirePortalAccount(this.store, this.clock, input.sessionToken)
    const revoked = await revokeAccountDevice(this.store, this.clock, row.id, input.deviceId)
    if (revoked) await this.audit.record({ action: 'device_revoked', accountId: row.id, ip: '' })
  }

  /** The command line's way to grant or take the admin role (kept off the wire). */
  async setAdmin(email: string, admin: boolean): Promise<Account> {
    const key = email.trim().toLowerCase()
    const row = await readRow(this.store, ACCOUNTS, key, AccountRowSchema)
    if (row === null) throw new CloudError('ACCOUNT_NOT_FOUND', 'no account with this email')
    const updated = await this.mutateAccount(row.id, (current) => ({ ...current, isAdmin: admin }))
    return toAccount(updated)
  }

  /**
   * The serialised account-row read-modify-write: re-reads inside the mutex,
   * refuses when the row vanished, writes the parsed row back.
   */
  private async mutateAccount(
    accountId: string,
    mutate: (row: AccountRow) => AccountRow,
  ): Promise<AccountRow> {
    return this.mutex.run(async () => {
      const row = await accountRowOf(this.store, accountId)
      if (row === null) throw new CloudError('UNAUTHORIZED', 'the portal session names a missing account')
      const next = mutate(row)
      await this.store.put(ACCOUNTS, next.email, JsonValueSchema.parse(next), next.id)
      return next
    })
  }
}

/** Validates a request body against a protocol schema, naming the first bad field. */
function parseBody<S extends z.ZodType>(schema: S, body: unknown): z.output<S> {
  const parsed = schema.safeParse(body)
  if (parsed.success) return parsed.data
  throw new CloudError('INVALID_BODY', 'the request body does not match the schema', {
    details: { path: firstPathSegment(parsed.error) },
  })
}

/**
 * The first segment of the first issue's path — the field a developer must
 * fix (E3). An unrecognized-key issue points at the object itself, so its
 * key list names the segment instead.
 */
function firstPathSegment(error: z.ZodError): string {
  const issue = error.issues[0]
  if (issue === undefined) return ''
  const segment = issue.path[0]
  if (segment !== undefined) return String(segment)
  if (issue.code === 'unrecognized_keys') return String(issue.keys[0] ?? '')
  return ''
}

/** The display name an account without one gets: the email's local part, ≤ 32 (R2). */
function defaultDisplayName(email: string): string {
  return email.slice(0, email.indexOf('@')).slice(0, 32)
}

/** Drops the account's live tokens of one kind, so an earlier mail link dies. */
async function revokeEmailTokens(store: CloudStore, accountId: string, kind: EmailTokenKind): Promise<void> {
  for (const doc of await store.find(EMAIL_TOKENS, `${kind}:${accountId}`)) {
    await store.delete(EMAIL_TOKENS, doc.key)
  }
}

/** Mints a one-time mail token and stores its row under the token's digest. */
async function insertEmailToken(
  store: CloudStore,
  bytes: ByteSource,
  kind: EmailTokenKind,
  accountId: string,
  ttlMs: number,
  now: number,
): Promise<string> {
  const token = mintToken('email', bytes)
  const row = EmailTokenRowSchema.parse({
    kind,
    accountId,
    expiresAt: now + ttlMs,
    usedAt: null,
    createdAt: new Date(now).toISOString(),
  })
  await store.insert(EMAIL_TOKENS, await digestOf(token), row, `${kind}:${accountId}`)
  return token
}

/**
 * Reads a mail token, checks kind and expiry, then consumes it with the
 * store's atomic delete — the delete is what makes "one-time" hold even for
 * two callers racing. Any failure reads as the one `INVALID_TOKEN` (R9).
 */
async function consumeEmailToken(
  store: CloudStore,
  token: string,
  kind: EmailTokenKind,
  now: number,
): Promise<EmailTokenRow> {
  const digest = await digestOf(token)
  const row = await readRow(store, EMAIL_TOKENS, digest, EmailTokenRowSchema)
  if (row === null || row.kind !== kind || row.expiresAt <= now) {
    throw new CloudError('INVALID_TOKEN', 'the token is unknown, expired or already used')
  }
  if (!(await store.delete(EMAIL_TOKENS, digest))) {
    throw new CloudError('INVALID_TOKEN', 'the token is unknown, expired or already used')
  }
  return row
}
