import { z } from 'zod'

import { accountServerConfig, nextIdOf, validateAccountFields } from '@infinia/v2-agent'
import type { JsonValue, SecretPort } from '@infinia/v2-protocol'

import { EmailError } from './email-errors.js'
import { rootFor, type EmailServiceContext } from './email-context.js'
import {
  EMPTY_ACCOUNTS,
  EMPTY_SENDS,
  EMPTY_SENT_LOG,
  type AccountsDocument,
  type SendsDocument,
  type SentLogDocument,
} from './email-documents.js'
import { MAIL_ACCOUNTS_KEY, MAIL_ARCHIVE_KEY, MAIL_SENDS_KEY, MAIL_SENT_LOG_KEY } from './email-store.js'
import { parseArguments, type EmailToolDefinition, type EmailToolModule, ID } from './email-tools.js'
import { defineEmailTool, jsonDocument, messageOf, redactPassword } from './email-tool-def.js'
import type { AccountRecord, AccountView, ArchiveRecord, MailServerFields } from './email-types.js'
import { accountView } from './email-types.js'

/**
 * The accounts card of the built-in `email` server (specs/mail R1–R5,
 * R30/R31): list, save, delete, set-default and the two connection tests.
 * `account_list` and the tests are model-visible; `account_save` /
 * `account_delete` / `account_set_default` are app-only. Passwords only
 * enter through `SecretPort.seal`, never leave a tool answer (R2); exactly
 * one account is default at any time (R3); deleting cascades the account's
 * send tasks, send log, archive rows and their `.eml` files (R4); the
 * connection tests only connect and log in, with the password redacted from
 * any failure text (R5).
 */

const SECURITY_ENUM = ['plain', 'starttls', 'ssl'] as const

/** The `mail.archive` document type for the R4 cascade (no EMPTY constant in `email-documents.ts` yet). */
type ArchiveDocument = ArchiveRecord[] & JsonValue
const EMPTY_ARCHIVE: ArchiveDocument = []

const SECURITY_JSON = { enum: ['plain', 'starttls', 'ssl'] } as const

const accountList = defineEmailTool({
  name: 'account_list',
  description: 'List the configured email accounts. Never includes credentials.',
  readOnly: true,
  inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  arguments: z.strictObject({}),
})

const accountSave = defineEmailTool({
  name: 'account_save',
  description:
    'Create (no id) or update an email account. Passwords are stored sealed; ' +
    'a blank password on update keeps the saved one.',
  appOnly: true,
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['displayName', 'email', 'smtpHost', 'smtpPort', 'smtpSecurity'],
    properties: {
      id: { type: 'integer', description: 'Absent = create a new account' },
      displayName: { type: 'string' },
      email: { type: 'string' },
      password: { type: 'string', description: 'Required on create; blank on update keeps the saved password' },
      smtpHost: { type: 'string' },
      smtpPort: { type: 'integer' },
      smtpSecurity: SECURITY_JSON,
      smtpTimeoutSeconds: { type: 'integer', description: '5–600, default 30' },
      smtpSkipCertVerify: { type: 'boolean' },
      imapHost: { type: 'string', description: 'Blank = IMAP not configured' },
      imapPort: { type: 'integer' },
      imapSecurity: SECURITY_JSON,
      imapSkipCertVerify: { type: 'boolean' },
      default: { type: 'boolean', description: 'Make this the default account' },
    },
  },
  arguments: z.strictObject({
    id: ID.optional(),
    displayName: z.string(),
    email: z.string(),
    password: z.string().optional(),
    smtpHost: z.string(),
    smtpPort: z.number().int(),
    smtpSecurity: z.enum(SECURITY_ENUM),
    smtpTimeoutSeconds: z.number().int().optional(),
    smtpSkipCertVerify: z.boolean().optional(),
    imapHost: z.string().optional(),
    imapPort: z.number().int().optional(),
    imapSecurity: z.enum(SECURITY_ENUM).optional(),
    imapSkipCertVerify: z.boolean().optional(),
    default: z.boolean().optional(),
  }),
})

const accountDelete = defineEmailTool({
  name: 'account_delete',
  description:
    'Delete an email account with its send tasks, send log, archive rows and archived .eml files. ' +
    'Refuses while the account has an open send.',
  appOnly: true,
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['id'],
    properties: { id: { type: 'integer' } },
  },
  arguments: z.strictObject({ id: ID }),
})

const accountSetDefault = defineEmailTool({
  name: 'account_set_default',
  description: 'Make the account the single default sending account.',
  appOnly: true,
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['id'],
    properties: { id: { type: 'integer' } },
  },
  arguments: z.strictObject({ id: ID }),
})

function testTool(protocol: 'smtp' | 'imap'): EmailToolDefinition<{ accountId: number }> {
  return defineEmailTool({
    name: protocol === 'smtp' ? 'account_test_smtp' : 'account_test_imap',
    description:
      protocol === 'smtp'
        ? 'Test the SMTP connection and login of a saved account. Sends nothing.'
        : 'Test the IMAP connection and login of a saved account. Fetches nothing.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['accountId'],
      properties: { accountId: { type: 'integer' } },
    },
    arguments: z.strictObject({ accountId: ID }),
  })
}

const accountTestSmtp = testTool('smtp')
const accountTestImap = testTool('imap')

function notFound(id: number): EmailError {
  return new EmailError('ACCOUNT_NOT_FOUND', `Email account not found: ${id}`)
}

async function sealPassword(secrets: SecretPort, password: string): Promise<string> {
  try {
    return await secrets.seal(password)
  } catch (error) {
    throw new EmailError('SECRET_LOCKED', `could not seal the account password: ${messageOf(error)}`)
  }
}

async function openPassword(secrets: SecretPort, sealed: string, accountId: number): Promise<string> {
  try {
    return await secrets.open(sealed)
  } catch (error) {
    throw new EmailError('SECRET_LOCKED', `account ${accountId}: the sealed password cannot be opened: ${messageOf(error)}`)
  }
}

async function listAccounts(ctx: EmailServiceContext): Promise<{ accounts: AccountView[] }> {
  const accounts = await ctx.store.read<AccountsDocument>(MAIL_ACCOUNTS_KEY, EMPTY_ACCOUNTS)
  const sorted = [...accounts].sort((a, b) =>
    a.isDefault === b.isDefault ? a.id - b.id : a.isDefault ? -1 : 1,
  )
  return { accounts: sorted.map(accountView) }
}

async function saveAccount(
  ctx: EmailServiceContext,
  args: z.output<typeof accountSave.arguments>,
): Promise<AccountView> {
  const check = validateAccountFields({
    displayName: args.displayName,
    email: args.email,
    smtpHost: args.smtpHost,
    smtpPort: args.smtpPort,
    smtpSecurity: args.smtpSecurity,
    smtpTimeoutSeconds: args.smtpTimeoutSeconds,
    smtpSkipCertVerify: args.smtpSkipCertVerify,
    imapHost: args.imapHost,
    imapPort: args.imapPort,
    imapSecurity: args.imapSecurity,
    imapSkipCertVerify: args.imapSkipCertVerify,
  })
  if (!check.ok) {
    throw new EmailError('INVALID_ARGUMENTS', `invalid arguments for 'account_save': ${check.problem.message}`, {
      path: check.problem.field,
    })
  }
  const fields = check.fields
  const documents = await ctx.store.update<AccountsDocument>(MAIL_ACCOUNTS_KEY, EMPTY_ACCOUNTS, async (current) => {
    const existing = args.id === undefined ? undefined : current.find((account) => account.id === args.id)
    if (args.id !== undefined && existing === undefined) throw notFound(args.id)
    if (current.some((account) => account.email === fields.email && account.id !== existing?.id)) {
      throw new EmailError(
        'INVALID_ARGUMENTS',
        "invalid arguments for 'account_save': an account with this email already exists",
        { path: 'email' },
      )
    }
    let passwordSealed: string
    if (existing === undefined) {
      if (args.password === undefined || args.password.trim() === '') {
        throw new EmailError(
          'INVALID_ARGUMENTS',
          "invalid arguments for 'account_save': password is required for a new account",
          { path: 'password' },
        )
      }
      passwordSealed = await sealPassword(ctx.secrets, args.password)
    } else {
      passwordSealed =
        args.password !== undefined && args.password.trim() !== ''
          ? await sealPassword(ctx.secrets, args.password)
          : existing.passwordSealed
    }
    const id = existing?.id ?? nextIdOf(current)
    const othersHaveDefault = current.some((account) => account.id !== id && account.isDefault)
    const isDefault = args.default === true || (existing?.isDefault ?? false) || !othersHaveDefault
    const record: AccountRecord = {
      id,
      displayName: fields.displayName,
      email: fields.email,
      passwordSealed,
      smtp: fields.smtp,
      imap: fields.imap,
      isDefault,
      createdAt: existing?.createdAt ?? new Date(ctx.clock.now()).toISOString(),
    }
    const replaced = existing !== undefined
    const list = current.map((account) =>
      account.id === id ? record : { ...account, isDefault: isDefault ? false : account.isDefault },
    )
    return jsonDocument(replaced ? list : [...list, record])
  })
  const saved = documents.find((account) => account.email === fields.email)
  if (saved === undefined) throw notFound(args.id ?? -1)
  return accountView(saved)
}

async function deleteAccount(
  ctx: EmailServiceContext,
  args: z.output<typeof accountDelete.arguments>,
  sessionId: string | null,
): Promise<{ deleted: boolean; id: number }> {
  const accounts = await ctx.store.read<AccountsDocument>(MAIL_ACCOUNTS_KEY, EMPTY_ACCOUNTS)
  const account = accounts.find((candidate) => candidate.id === args.id)
  if (account === undefined) throw notFound(args.id)
  const sends = await ctx.store.read<SendsDocument>(MAIL_SENDS_KEY, EMPTY_SENDS)
  const now = ctx.clock.now()
  const hasOpenSend = sends.some(
    (task) =>
      task.accountId === args.id &&
      (task.status === 'SENDING' || (task.status === 'PENDING' && task.expiresAt > now)),
  )
  if (hasOpenSend) {
    throw new EmailError('ACCOUNT_HAS_OPEN_SEND', `account ${args.id} has an open send operation`)
  }
  await ctx.store.update<AccountsDocument>(MAIL_ACCOUNTS_KEY, EMPTY_ACCOUNTS, (current) => {
    const remaining = current.filter((candidate) => candidate.id !== args.id)
    if (!account.isDefault) return jsonDocument(remaining)
    let promoted: AccountRecord | undefined
    for (const candidate of remaining) {
      if (promoted === undefined || candidate.id < promoted.id) promoted = candidate
    }
    return jsonDocument(
      remaining.map((candidate) => (candidate.id === promoted?.id ? { ...candidate, isDefault: true } : candidate)),
    )
  })
  await ctx.store.update<SendsDocument>(MAIL_SENDS_KEY, EMPTY_SENDS, (current) =>
    jsonDocument(current.filter((task) => task.accountId !== args.id)),
  )
  await ctx.store.update<SentLogDocument>(MAIL_SENT_LOG_KEY, EMPTY_SENT_LOG, (current) =>
    jsonDocument(current.filter((log) => log.accountEmail !== account.email)),
  )
  const archive = await ctx.store.read<ArchiveDocument>(MAIL_ARCHIVE_KEY, EMPTY_ARCHIVE)
  const doomed = archive.filter((record) => record.accountId === args.id)
  if (doomed.length > 0) {
    await ctx.store.update<ArchiveDocument>(MAIL_ARCHIVE_KEY, EMPTY_ARCHIVE, (current) =>
      jsonDocument(current.filter((record) => record.accountId !== args.id)),
    )
    // Best-effort `.eml` cleanup (R4): a missing or locked file never fails the deletion.
    for (const record of doomed) {
      try {
        const rooted = await rootFor(ctx, sessionId, record.emlPath)
        await ctx.fs.remove(rooted.root, rooted.path)
      } catch (error) {
        ctx.logger.warn('account_delete: could not remove archived file', { path: record.emlPath, error: messageOf(error) })
      }
    }
  }
  return { deleted: true, id: args.id }
}

async function setDefaultAccount(
  ctx: EmailServiceContext,
  args: z.output<typeof accountSetDefault.arguments>,
): Promise<{ account: AccountView }> {
  const documents = await ctx.store.update<AccountsDocument>(MAIL_ACCOUNTS_KEY, EMPTY_ACCOUNTS, (current) => {
    if (!current.some((account) => account.id === args.id)) throw notFound(args.id)
    return jsonDocument(current.map((account) => ({ ...account, isDefault: account.id === args.id })))
  })
  const saved = documents.find((account) => account.id === args.id)
  if (saved === undefined) throw notFound(args.id)
  return { account: accountView(saved) }
}

async function testConnection(
  ctx: EmailServiceContext,
  args: { accountId: number },
  signal: AbortSignal,
  protocol: 'smtp' | 'imap',
): Promise<{ ok: boolean; protocol: 'smtp' | 'imap' }> {
  const accounts = await ctx.store.read<AccountsDocument>(MAIL_ACCOUNTS_KEY, EMPTY_ACCOUNTS)
  const account = accounts.find((candidate) => candidate.id === args.accountId)
  if (account === undefined) throw notFound(args.accountId)
  if (protocol === 'imap' && account.imap === null) {
    throw new EmailError('IMAP_NOT_CONFIGURED', `IMAP is not configured for account: ${args.accountId}`)
  }
  const password = await openPassword(ctx.secrets, account.passwordSealed, args.accountId)
  const fields: MailServerFields | null = protocol === 'smtp' ? account.smtp : account.imap
  if (fields === null) {
    throw new EmailError('IMAP_NOT_CONFIGURED', `IMAP is not configured for account: ${args.accountId}`)
  }
  const config = accountServerConfig(fields, account.email, password)
  try {
    if (protocol === 'smtp') await ctx.mail.testSmtp(config, signal)
    else await ctx.mail.testImap(config, signal)
  } catch (error) {
    throw new EmailError(
      'CONNECTION_FAILED',
      `${protocol === 'smtp' ? 'SMTP' : 'IMAP'} connection test failed: ${redactPassword(messageOf(error), password)}`,
    )
  }
  return { ok: true, protocol }
}

/** The accounts card module: the six tools and their dispatcher. */
export function createEmailAccountModule(): EmailToolModule {
  const tools = [accountList, accountSave, accountDelete, accountSetDefault, accountTestSmtp, accountTestImap]
  return {
    tools,
    async handle(name, rawArguments, ctx, sessionId, signal) {
      switch (name) {
        case 'account_list':
          return await listAccounts(ctx)
        case 'account_save':
          return await saveAccount(ctx, parseArguments(accountSave, rawArguments))
        case 'account_delete':
          return await deleteAccount(ctx, parseArguments(accountDelete, rawArguments), sessionId)
        case 'account_set_default':
          return await setDefaultAccount(ctx, parseArguments(accountSetDefault, rawArguments))
        case 'account_test_smtp':
          return await testConnection(ctx, parseArguments(accountTestSmtp, rawArguments), signal, 'smtp')
        case 'account_test_imap':
          return await testConnection(ctx, parseArguments(accountTestImap, rawArguments), signal, 'imap')
        default:
          throw new EmailError('INTERNAL_ERROR', `tool ${name} is not part of the accounts card`)
      }
    },
  }
}
