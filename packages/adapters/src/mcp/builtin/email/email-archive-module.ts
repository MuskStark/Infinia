import { queryArchive } from '@infinia/v2-agent'
import { z } from 'zod'
import type { Clock, MailServerConfig } from '@infinia/v2-protocol'

import { EmailError } from './email-errors.js'
import { rootFor } from './email-context.js'
import type { EmailServiceContext } from './email-context.js'
import { EmailJobRegistry } from './email-jobs.js'
import type { EmailJobStatusView } from './email-jobs.js'
import { assertRangeOrder, epochMsOf, runArchiveCollect } from './email-archive-run.js'
import type { ArchiveRunPlan } from './email-archive-run.js'
import { MAIL_ACCOUNTS_KEY, MAIL_ARCHIVE_KEY } from './email-store.js'
import { parseArguments, uiMeta, ID } from './email-tools.js'
import type { EmailToolAnnotations, EmailToolDefinition, EmailToolInputSchema, EmailToolModule } from './email-tools.js'
import type { AccountRecord, ArchiveRecord } from './email-types.js'

/**
 * The archive card's tools of the built-in `email` server (specs/mail R25–R29
 * and the 接口 table rows `imap_folders`, `archive_start`,
 * `archive_status`/`archive_cancel`, `archive_query`/`archive_detail`): the
 * model-visible IMAP folder listing, the background collect with its
 * app-only status/cancel pair, and the metadata query/detail reads over the
 * `mail.archive` document. Nothing here returns a message body — the
 * metadata and the `.eml` path are all a caller ever sees (R24, R27).
 */

const IMAP_FOLDERS_ARGUMENTS = z.strictObject({ accountId: ID })

const ARCHIVE_START_ARGUMENTS = z.strictObject({
  accountId: ID,
  folder: z.string().trim().min(1),
  outputDirectory: z.string().min(1),
  start: z.string().optional(),
  end: z.string().optional(),
})

const ARCHIVE_QUERY_ARGUMENTS = z.strictObject({
  accountId: ID.optional(),
  folder: z.string().optional(),
  sender: z.string().optional(),
  subject: z.string().optional(),
  start: z.string().optional(),
  end: z.string().optional(),
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(100).optional(),
})

const ARCHIVE_DETAIL_ARGUMENTS = z.strictObject({ id: ID })

const ARCHIVE_STATUS_ARGUMENTS = z.strictObject({
  jobId: z.string().min(1),
  cursor: z.number().int().min(0).optional(),
})

const ARCHIVE_CANCEL_ARGUMENTS = z.strictObject({ jobId: z.string().min(1) })

const READ_ANNOTATIONS: EmailToolAnnotations = { readOnlyHint: true }
const WRITE_ANNOTATIONS: EmailToolAnnotations = {}

/** The hand-written JSON Schema shape of the definitions below. */
function schemaOf(properties: Record<string, object>, required: string[]): EmailToolInputSchema {
  return { type: 'object', properties, additionalProperties: false, required }
}

const ACCOUNT_ID_PROPERTY: Record<string, object> = {
  accountId: { type: 'number', description: 'The id of an existing account (from account_list)' },
}

const ISO_PROPERTY = {
  type: 'string',
  description: 'ISO-8601 timestamp, e.g. 2026-01-31T23:59:59.999Z',
}

/** The six tools, in the order the spec's 工具面与权限 rows list them (R30). */
const IMAP_FOLDERS_TOOL: EmailToolDefinition<z.infer<typeof IMAP_FOLDERS_ARGUMENTS>> = {
  name: 'imap_folders',
  description:
    'List the folders of an account IMAP mailbox that hold messages, INBOX first. ' +
    'Errors: ACCOUNT_NOT_FOUND, IMAP_NOT_CONFIGURED, IMAP_FOLDER_UNKNOWN, IMAP_NO_STABLE_UIDS, SECRET_LOCKED.',
  annotations: READ_ANNOTATIONS,
  inputSchema: schemaOf({ ...ACCOUNT_ID_PROPERTY }, ['accountId']),
  arguments: IMAP_FOLDERS_ARGUMENTS,
  meta: uiMeta(),
}

const ARCHIVE_START_TOOL: EmailToolDefinition<z.infer<typeof ARCHIVE_START_ARGUMENTS>> = {
  name: 'archive_start',
  description:
    'Start collecting an IMAP folder into an output directory as a background job: raw messages become ' +
    '<outputDirectory>/account-<id>/folder-<hash>/<subject>_<uid>.eml files plus searchable metadata, deduped ' +
    'on (account, folder, uid). Answers {jobId} at once; poll archive_status. ' +
    'Errors: ACCOUNT_NOT_FOUND, IMAP_NOT_CONFIGURED, START_AFTER_END, WORKSPACE_UNAVAILABLE, SECRET_LOCKED, INVALID_ARGUMENTS.',
  annotations: WRITE_ANNOTATIONS,
  inputSchema: schemaOf(
    {
      ...ACCOUNT_ID_PROPERTY,
      folder: { type: 'string', description: 'The IMAP folder to collect, e.g. INBOX' },
      outputDirectory: { type: 'string', description: 'Directory for the .eml tree; absolute or project-relative' },
      start: ISO_PROPERTY,
      end: ISO_PROPERTY,
    },
    ['accountId', 'folder', 'outputDirectory'],
  ),
  arguments: ARCHIVE_START_ARGUMENTS,
  meta: uiMeta(),
}

const ARCHIVE_QUERY_TOOL: EmailToolDefinition<z.infer<typeof ARCHIVE_QUERY_ARGUMENTS>> = {
  name: 'archive_query',
  description:
    'Search archived-message metadata: sender and subject match as case-insensitive literal substrings ' +
    '(no wildcard characters), folder and account match exactly, start/end bound sentAt. Ordered newest first. ' +
    'Returns metadata only, never message bodies.',
  annotations: READ_ANNOTATIONS,
  inputSchema: schemaOf(
    {
      accountId: { type: 'number' },
      folder: { type: 'string' },
      sender: { type: 'string' },
      subject: { type: 'string' },
      start: ISO_PROPERTY,
      end: ISO_PROPERTY,
      offset: { type: 'number', minimum: 0 },
      limit: { type: 'number', minimum: 1, maximum: 100 },
    },
    [],
  ),
  arguments: ARCHIVE_QUERY_ARGUMENTS,
  meta: uiMeta(),
}

const ARCHIVE_DETAIL_TOOL: EmailToolDefinition<z.infer<typeof ARCHIVE_DETAIL_ARGUMENTS>> = {
  name: 'archive_detail',
  description:
    'Return one archived message full metadata, including the .eml path. ' +
    'Errors: ARCHIVE_NOT_FOUND.',
  annotations: READ_ANNOTATIONS,
  inputSchema: schemaOf({ id: { type: 'number', description: 'The archived message id' } }, ['id']),
  arguments: ARCHIVE_DETAIL_ARGUMENTS,
  meta: uiMeta(),
}

const ARCHIVE_STATUS_TOOL: EmailToolDefinition<z.infer<typeof ARCHIVE_STATUS_ARGUMENTS>> = {
  name: 'archive_status',
  description:
    'Poll one archive job and drain its progress lines after the given cursor. App-only. ' +
    'Errors: JOB_NOT_FOUND.',
  annotations: READ_ANNOTATIONS,
  inputSchema: schemaOf(
    {
      jobId: { type: 'string', description: 'The id archive_start answered' },
      cursor: { type: 'number', minimum: 0, description: 'The previous answer cursor' },
    },
    ['jobId'],
  ),
  arguments: ARCHIVE_STATUS_ARGUMENTS,
  meta: uiMeta(['app']),
}

const ARCHIVE_CANCEL_TOOL: EmailToolDefinition<z.infer<typeof ARCHIVE_CANCEL_ARGUMENTS>> = {
  name: 'archive_cancel',
  description:
    'Cancel a running archive job; the collect stops with state CANCELLED. ' +
    'Errors: JOB_NOT_RUNNING.',
  annotations: WRITE_ANNOTATIONS,
  inputSchema: schemaOf({ jobId: { type: 'string', description: 'The id archive_start answered' } }, ['jobId']),
  arguments: ARCHIVE_CANCEL_ARGUMENTS,
  meta: uiMeta(['app']),
}

const EMAIL_ARCHIVE_TOOLS: readonly EmailToolDefinition[] = [
  IMAP_FOLDERS_TOOL,
  ARCHIVE_START_TOOL,
  ARCHIVE_QUERY_TOOL,
  ARCHIVE_DETAIL_TOOL,
  ARCHIVE_STATUS_TOOL,
  ARCHIVE_CANCEL_TOOL,
]

/** The stored account with `id`, or `ACCOUNT_NOT_FOUND`. */
async function accountOf(ctx: EmailServiceContext, accountId: number): Promise<AccountRecord> {
  const accounts = await ctx.store.read<AccountRecord[]>(MAIL_ACCOUNTS_KEY, [])
  const account = accounts.find((candidate) => candidate.id === accountId)
  if (account === undefined) throw new EmailError('ACCOUNT_NOT_FOUND', `Unknown account: ${accountId}`)
  return account
}

/** Asserts IMAP is configured, opens the sealed password and maps the config. */
async function imapConfigOf(ctx: EmailServiceContext, account: AccountRecord): Promise<MailServerConfig> {
  if (account.imap === null) {
    throw new EmailError('IMAP_NOT_CONFIGURED', `IMAP is not configured for account: ${account.id}`)
  }
  let pass: string
  try {
    pass = await ctx.secrets.open(account.passwordSealed)
  } catch {
    throw new EmailError('SECRET_LOCKED', 'Account credentials are locked')
  }
  return {
    host: account.imap.host,
    port: account.imap.port,
    security: account.imap.security,
    timeoutMs: account.imap.timeoutSeconds * 1000,
    skipCertVerify: account.imap.skipCertVerify,
    auth: { user: account.email, pass },
  }
}

/** The transport IMAP codes the email surface names with the same spelling. */
const TRANSPORT_IMAP_CODES = new Set(['IMAP_FOLDER_UNKNOWN', 'IMAP_NO_STABLE_UIDS'])

/**
 * Maps a `MailPort` rejection onto the email codes where the spec names the
 * same code; anything else propagates and the shell answers INTERNAL_ERROR.
 */
function mailPortError(error: unknown): unknown {
  const code =
    typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : ''
  if (!TRANSPORT_IMAP_CODES.has(code)) return error
  const message = error instanceof Error ? error.message : String(error)
  const bare = message.startsWith(`${code}: `) ? message.slice(code.length + 2) : message
  return new EmailError(code === 'IMAP_FOLDER_UNKNOWN' ? 'IMAP_FOLDER_UNKNOWN' : 'IMAP_NO_STABLE_UIDS', bare)
}

/** ISO timestamps of a stored record's view (R29 answers carry ISO strings). */
function isoOf(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString()
}

/** The metadata view of a stored record: every epoch-millisecond as ISO (R29). */
function archiveView(record: ArchiveRecord): Record<string, unknown> {
  return {
    id: record.id,
    accountId: record.accountId,
    accountEmail: record.accountEmail,
    folder: record.folder,
    uid: record.uid,
    subject: record.subject,
    from: record.from,
    recipients: record.recipients,
    sentAt: isoOf(record.sentAt),
    receivedAt: isoOf(record.receivedAt),
    hasAttachment: record.hasAttachment,
    bodyPreview: record.bodyPreview,
    emlPath: record.emlPath,
    archivedAt: isoOf(record.archivedAt),
  }
}

async function imapFolders(ctx: EmailServiceContext, args: { accountId: number }, signal: AbortSignal): Promise<unknown> {
  const account = await accountOf(ctx, args.accountId)
  const config = await imapConfigOf(ctx, account)
  try {
    return { folders: await ctx.mail.listFolders(config, signal) }
  } catch (error) {
    throw mailPortError(error)
  }
}

async function archiveStart(
  ctx: EmailServiceContext,
  jobs: EmailJobRegistry,
  args: z.infer<typeof ARCHIVE_START_ARGUMENTS>,
  sessionId: string | null,
): Promise<unknown> {
  const account = await accountOf(ctx, args.accountId)
  const config = await imapConfigOf(ctx, account)
  const rooted = await rootFor(ctx, sessionId, args.outputDirectory)
  const start = epochMsOf(args.start, 'start')
  const end = epochMsOf(args.end, 'end')
  assertRangeOrder(start, end)
  const directory = rooted.path === '.' ? '' : rooted.path.replace(/^\/+|\/+$/g, '')
  const plan: ArchiveRunPlan = {
    config,
    folder: args.folder,
    range: { ...(start === undefined ? {} : { start }), ...(end === undefined ? {} : { end }) },
    root: rooted.root,
    directory,
    accountId: account.id,
    accountEmail: account.email,
  }
  const jobId = jobs.start('archive', (job) => runArchiveCollect(ctx, plan, job))
  return { jobId }
}

function archiveStatus(jobs: EmailJobRegistry, args: { jobId: string; cursor?: number | undefined }): EmailJobStatusView {
  const view = jobs.status(args.jobId, args.cursor ?? 0)
  if (view === null) throw new EmailError('JOB_NOT_FOUND', `Unknown archive job: ${args.jobId}`)
  return view
}

function archiveCancel(jobs: EmailJobRegistry, args: { jobId: string }): unknown {
  if (!jobs.cancel(args.jobId)) {
    throw new EmailError('JOB_NOT_RUNNING', `job is no longer running: ${args.jobId}`)
  }
  return { jobId: args.jobId }
}

async function archiveQuery(
  ctx: EmailServiceContext,
  args: z.infer<typeof ARCHIVE_QUERY_ARGUMENTS>,
): Promise<unknown> {
  const records = await ctx.store.read<ArchiveRecord[]>(MAIL_ARCHIVE_KEY, [])
  const messages = queryArchive(records, {
    sender: args.sender,
    subject: args.subject,
    accountId: args.accountId,
    folder: args.folder,
    start: epochMsOf(args.start, 'start'),
    end: epochMsOf(args.end, 'end'),
    offset: args.offset,
    limit: args.limit,
  })
  return { messages: messages.map(archiveView) }
}

async function archiveDetail(ctx: EmailServiceContext, args: { id: number }): Promise<unknown> {
  const records = await ctx.store.read<ArchiveRecord[]>(MAIL_ARCHIVE_KEY, [])
  const record = records.find((candidate) => candidate.id === args.id)
  if (record === undefined) throw new EmailError('ARCHIVE_NOT_FOUND', `Archived message not found: ${args.id}`)
  return archiveView(record)
}

/**
 * The archive card's module (specs/mail R25–R29): the six tools behind one
 * dispatcher, plus the job registry the module owns — the composition root
 * builds the module once per host, so the registry (and its 30-minute keep
 * window) lives for the process.
 */
export interface EmailArchiveModule extends EmailToolModule {
  /** The archive job registry this module starts its jobs in. */
  readonly jobs: EmailJobRegistry
}

export interface EmailArchiveModuleOptions {
  /** The host clock (job ids, elapsed times, the 30-minute keep window). */
  clock: Clock
  /** An existing registry to share; a fresh one is built when omitted. */
  jobs?: EmailJobRegistry
}

export function createEmailArchiveModule(options: EmailArchiveModuleOptions): EmailArchiveModule {
  const jobs = options.jobs ?? new EmailJobRegistry(options.clock)
  const module: EmailArchiveModule = {
    tools: EMAIL_ARCHIVE_TOOLS,
    jobs,
    async handle(name, rawArguments, ctx, sessionId, signal) {
      switch (name) {
        case 'imap_folders':
          return await imapFolders(ctx, parseArguments(IMAP_FOLDERS_TOOL, rawArguments), signal)
        case 'archive_start':
          return await archiveStart(ctx, jobs, parseArguments(ARCHIVE_START_TOOL, rawArguments), sessionId)
        case 'archive_query':
          return await archiveQuery(ctx, parseArguments(ARCHIVE_QUERY_TOOL, rawArguments))
        case 'archive_detail':
          return await archiveDetail(ctx, parseArguments(ARCHIVE_DETAIL_TOOL, rawArguments))
        case 'archive_status':
          return archiveStatus(jobs, parseArguments(ARCHIVE_STATUS_TOOL, rawArguments))
        case 'archive_cancel':
          return archiveCancel(jobs, parseArguments(ARCHIVE_CANCEL_TOOL, rawArguments))
        default:
          throw new EmailError('INTERNAL_ERROR', `the archive module does not own the tool: ${name}`)
      }
    },
  }
  return module
}
