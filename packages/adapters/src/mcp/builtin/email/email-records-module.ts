import { z } from 'zod'

import { EmailError } from './email-errors.js'
import type { EmailServiceContext } from './email-context.js'
import { EMPTY_SENT_LOG, EMPTY_SENDS, type SendsDocument, type SentLogDocument } from './email-documents.js'
import { MAIL_SENDS_KEY, MAIL_SENT_LOG_KEY } from './email-store.js'
import { parseArguments, uiMeta, type EmailToolDefinition, type EmailToolModule } from './email-tools.js'

/**
 * The `records_query` tool of the built-in `email` server (specs/mail 接口,
 * R24): the send audit — tasks (the confirmation lifecycle) and per-message
 * results — filtered and paged, answering metadata and recipients only,
 * never bodies or credentials. `query` is a substring match over the
 * lowercased account email, subject and recipients JSON (and the
 * confirmation id for tasks); a task matches when its own id or any of its
 * messages match.
 */

const RECORDS_QUERY_ARGUMENTS = z.strictObject({
  confirmationId: z.string().optional(),
  taskStatus: z.string().optional(),
  messageStatus: z.string().optional(),
  query: z.string().optional(),
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(100).optional(),
})
type RecordsQueryArguments = z.output<typeof RECORDS_QUERY_ARGUMENTS>

const RECORDS_QUERY_DEFINITION: EmailToolDefinition<RecordsQueryArguments> = {
  name: 'records_query',
  description:
    'Search the send audit (specs/mail R24): send tasks and per-message results — metadata only, never bodies. ' +
    'Filters: confirmationId, taskStatus, messageStatus, and a query substring over the account email, subject, ' +
    'recipients (and, for tasks, the confirmation id). Tasks answer {confirmationId,accountId,mode,status,' +
    'sentCount,totalCount,updatedAt,expiresAt}; messages answer {id,confirmationId,accountEmail,subject,status,' +
    'recipients,attachments,errorMessage,sentAt}. Default limit 50 (1–100); offset >= 0.',
  annotations: { readOnlyHint: true },
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      confirmationId: { type: 'string', description: 'Only this confirmation' },
      taskStatus: {
        type: 'string',
        enum: ['PENDING', 'SENDING', 'COMPLETED', 'PARTIAL_FAILED', 'FAILED', 'REJECTED', 'EXPIRED'],
        description: 'Only tasks with this status',
      },
      messageStatus: { type: 'string', enum: ['SUCCESS', 'FAILED'], description: 'Only messages with this status' },
      query: { type: 'string', description: 'Substring over account email, subject, recipients JSON' },
      offset: { type: 'number', minimum: 0, description: 'Default 0' },
      limit: { type: 'number', minimum: 1, maximum: 100, description: 'Default 50, at most 100' },
    },
  },
  arguments: RECORDS_QUERY_ARGUMENTS,
  meta: uiMeta(),
}

/** Default and bounds of the page (digest §2.2: limit 1–100, default 50). */
const DEFAULT_LIMIT = 50

function contains(haystack: string, needle: string): boolean {
  return haystack.toLowerCase().includes(needle)
}

/** Whether one log row matches the query over email, subject, recipients. */
function messageMatchesQuery(
  query: string,
  log: { accountEmail: string; subject: string; recipients: { to: string[]; cc: string[]; bcc: string[] } },
): boolean {
  return (
    contains(log.accountEmail, query) ||
    contains(log.subject, query) ||
    contains(JSON.stringify(log.recipients), query)
  )
}

/** `records_query`: the filtered, paged audit over sends and sent log. */
async function recordsQuery(ctx: EmailServiceContext, args: RecordsQueryArguments): Promise<Record<string, unknown>> {
  const offset = args.offset ?? 0
  const limit = args.limit ?? DEFAULT_LIMIT
  const query = (args.query ?? '').trim().toLowerCase()

  const logs = await ctx.store.read<SentLogDocument>(MAIL_SENT_LOG_KEY, EMPTY_SENT_LOG)
  const messages = logs
    .filter((log) => args.confirmationId === undefined || log.confirmationId === args.confirmationId)
    .filter((log) => args.messageStatus === undefined || args.messageStatus === '' || log.status === args.messageStatus)
    .filter((log) => query === '' || messageMatchesQuery(query, log))
    .sort((left, right) => right.sentAt - left.sentAt)
    .slice(offset, offset + limit)
    .map((log) => ({
      id: log.id,
      confirmationId: log.confirmationId,
      accountEmail: log.accountEmail,
      subject: log.subject,
      status: log.status,
      recipients: log.recipients,
      attachments: [...log.attachments],
      errorMessage: log.errorMessage,
      sentAt: new Date(log.sentAt).toISOString(),
    }))

  // A task matches the query through its own id or any of its messages.
  const queryMatchedIds = new Set(
    logs.filter((log) => query === '' || messageMatchesQuery(query, log)).map((log) => log.confirmationId),
  )
  const sends = await ctx.store.read<SendsDocument>(MAIL_SENDS_KEY, EMPTY_SENDS)
  const tasks = sends
    .filter((task) => args.confirmationId === undefined || task.confirmationId === args.confirmationId)
    .filter((task) => args.taskStatus === undefined || args.taskStatus === '' || task.status === args.taskStatus)
    .filter(
      (task) =>
        query === '' ||
        contains(task.confirmationId, query) ||
        (task.confirmationId !== null && queryMatchedIds.has(task.confirmationId)),
    )
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .slice(offset, offset + limit)
    .map((task) => ({
      confirmationId: task.confirmationId,
      accountId: task.accountId,
      mode: task.mode,
      status: task.status,
      sentCount: task.sentCount,
      totalCount: task.totalCount,
      updatedAt: new Date(task.updatedAt).toISOString(),
      expiresAt: new Date(task.expiresAt).toISOString(),
    }))

  return { tasks, messages }
}

/** The records module: the `records_query` tool. */
export function createEmailRecordsModule(): EmailToolModule {
  const tools = [RECORDS_QUERY_DEFINITION] as const
  return {
    tools,
    async handle(name, args, ctx) {
      if (name !== 'records_query') {
        throw new EmailError('INTERNAL_ERROR', `the records module does not own the tool: ${name}`)
      }
      return await recordsQuery(ctx, parseArguments(RECORDS_QUERY_DEFINITION, args))
    },
  }
}
