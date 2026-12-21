import type { App, McpUiHostContext, StandardSchemaV1 } from '@modelcontextprotocol/ext-apps'
import type { BridgeClient, InitialCall } from './client.js'
import { mapCallFailure, mapToolResult, type ToolResult } from './result.js'
import type {
  AccountSaveParams,
  ArchiveQueryParams,
  ArchiveStartParams,
  BatchParams,
  ContactSaveParams,
  ContactsImportParams,
  ContactsQueryParams,
  RecordsQueryParams,
  SendPrepareParams,
} from '../types.js'

export const APP_INFO = { name: 'infinia-mail', version: '1.0.0' } as const

/** The project extension request the host declares under `hostCapabilities.experimental`
 * (specs/excel R36): the native file and directory pickers. */
export const PICK_PATH_METHOD = 'infinia/pick-path'

/** The wire answer `{ path: string | null }`, checked loosely — the strictness lives in pickPath. */
const PICK_PATH_RESULT: StandardSchemaV1<unknown, Record<string, unknown>> = {
  '~standard': {
    version: 1,
    vendor: 'infinia',
    types: { input: undefined, output: {} },
    validate: (value: unknown) =>
      typeof value === 'object' && value !== null && !Array.isArray(value)
        ? { value: value as Record<string, unknown> }
        : { issues: [{ message: 'pick-path result is not an object' }] },
  },
}

/**
 * Sending can run for a while past the 15 s confirm window (R22), the host applies its own
 * timeoutHint, so the client uses a timeout far above it instead of the SDK's 60 s default.
 * 2e9 ms stays below the 2^31-1 setTimeout ceiling, i.e. the promise stays pending until the
 * host answers. A native picker dialog can also stay open for minutes, so pickPath reuses it.
 */
const LONG_TIMEOUT_MS = 2_000_000_000

/** True exactly when the host declared `infinia/pick-path` as a non-null, non-array object. */
function supportsPickPath(instance: App): boolean {
  const declared = instance.getHostCapabilities()?.experimental?.[PICK_PATH_METHOD]
  return typeof declared === 'object' && declared !== null && !Array.isArray(declared)
}

/** Optional keys with an empty value are omitted entirely, so the wire params stay minimal. */
function putStrings(args: Record<string, unknown>, key: string, values: string[] | undefined): void {
  if (values !== undefined && values.length > 0) args[key] = values
}

function putText(args: Record<string, unknown>, key: string, value: string | undefined): void {
  if (value !== undefined && value !== '') args[key] = value
}

export interface AppBridgeClient extends BridgeClient {
  /** Registers the notification listeners; runs before the handshake completes. */
  attach(app: App): void
  /** Called once the handshake has completed; publishes host context and any initial pair. */
  markConnected(): void
}

export function createAppBridgeClient(onChange?: () => void): AppBridgeClient {
  let app: App | null = null
  let hostToolName: string | null = null
  let recordedInput: Record<string, unknown> | null = null
  let recordedResult: ToolResult | null = null
  let initialPublished = false

  function publishInitial(): void {
    if (initialPublished || recordedInput === null || recordedResult === null) return
    initialPublished = true
    const input = recordedInput
    const result = recordedResult
    const tool = hostToolName
    if (tool === null) return
    const initial: InitialCall = { tool, input, result }
    client.initial = initial
    onChange?.()
  }

  function applyContext(context: McpUiHostContext | undefined): void {
    client.locale = typeof context?.locale === 'string' && context.locale.startsWith('en') ? 'en' : 'zh'
    client.theme = context?.theme === 'dark' ? 'dark' : 'light'
    onChange?.()
  }

  async function callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    if (app === null) return { ok: false, code: 'DENIED', message: '' }
    try {
      const result = await app.callServerTool({ name, arguments: args }, { timeout: LONG_TIMEOUT_MS })
      return mapToolResult(result)
    } catch (error) {
      return mapCallFailure(error)
    }
  }

  const client: AppBridgeClient = {
    ready: false,
    locale: 'zh',
    theme: 'light',
    initial: null,
    canPickPath: false,

    accountList: () => callTool('account_list', {}),
    accountSave: (params: AccountSaveParams) => callTool('account_save', onlyDefined(params)),
    accountDelete: id => callTool('account_delete', { id }),
    accountSetDefault: id => callTool('account_set_default', { id }),
    accountTestSmtp: accountId => callTool('account_test_smtp', { accountId }),
    accountTestImap: accountId => callTool('account_test_imap', { accountId }),
    contactsQuery: (params: ContactsQueryParams) => callTool('contacts_query', onlyDefined(params)),
    contactSave: (params: ContactSaveParams) => callTool('contact_save', onlyDefined(params)),
    contactDelete: id => callTool('contact_delete', { id }),
    tagsList: () => callTool('tags_list', {}),
    tagSave: (tag: { id?: string; name: string }) => callTool('tag_save', onlyDefined(tag)),
    tagDelete: id => callTool('tag_delete', { id }),
    tagsAssign: (contactIds, tagIds) => callTool('tags_assign', { contactIds, tagIds }),
    contactsImportPreview: (params: ContactsImportParams) => callTool('contacts_import_preview', onlyDefined(params)),
    contactsImportCommit: (params: ContactsImportParams) => callTool('contacts_import_commit', onlyDefined(params)),
    batchPreview: (params: BatchParams) => callTool('batch_preview', batchArgs(params)),
    sendPrepare: (params: SendPrepareParams) => callTool('send_prepare', sendPrepareArgs(params)),
    sendConfirm: confirmationId => callTool('send_confirm', { confirmationId }),
    sendReject: confirmationId => callTool('send_reject', { confirmationId }),
    sendStatus: confirmationId => callTool('send_status', { confirmationId }),
    recordsQuery: (params: RecordsQueryParams) => callTool('records_query', onlyDefined(params)),
    imapFolders: accountId => callTool('imap_folders', { accountId }),
    archiveStart: (params: ArchiveStartParams) => callTool('archive_start', onlyDefined(params)),
    archiveStatus: (jobId, cursor) => callTool('archive_status', cursor === undefined ? { jobId } : { jobId, cursor }),
    archiveCancel: jobId => callTool('archive_cancel', { jobId }),
    archiveQuery: (params: ArchiveQueryParams) => callTool('archive_query', onlyDefined(params)),
    archiveDetail: id => callTool('archive_detail', { id }),

    async pickPath(kind, accept): Promise<string | null> {
      if (app === null) return null
      const params: Record<string, unknown> = kind === 'file' ? { kind: 'file', accept: accept ?? [] } : { kind: 'directory' }
      try {
        const result = await app.request({ method: PICK_PATH_METHOD, params }, PICK_PATH_RESULT, {
          timeout: LONG_TIMEOUT_MS,
        })
        return typeof result['path'] === 'string' ? result['path'] : null
      } catch {
        // A denial, a timeout or a malformed answer all read as "the dialog was cancelled".
        return null
      }
    },
    async tellAssistant(text: string): Promise<void> {
      if (app === null) throw new Error('bridge is not connected')
      const result = await app.sendMessage({ role: 'user', content: [{ type: 'text', text }] })
      if (result.isError === true) throw new Error('message denied by user')
    },

    attach(instance: App): void {
      app = instance
      instance.addEventListener('toolinput', params => {
        if (recordedInput === null) recordedInput = params.arguments ?? {}
        publishInitial()
      })
      instance.addEventListener('toolresult', params => {
        if (recordedResult === null) recordedResult = mapToolResult(params)
        publishInitial()
      })
      instance.addEventListener('hostcontextchanged', params => {
        applyContext(params)
      })
    },

    markConnected(): void {
      if (client.ready) return
      if (app !== null) {
        const context = app.getHostContext()
        const toolInfo = context?.toolInfo?.tool?.name
        hostToolName = typeof toolInfo === 'string' ? toolInfo : null
        applyContext(context)
        client.canPickPath = supportsPickPath(app)
      }
      client.ready = true
      publishInitial()
      onChange?.()
    },
  }

  return client
}

/** Drops keys whose value is undefined (exact optional property types keep this honest). */
function onlyDefined(params: object): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) out[key] = value
  }
  return out
}

/**
 * The batch wire params — shared verbatim by batch_preview and send_prepare so the prepare
 * call is byte-identical to the preview the user just saw (R36).
 */
export function batchArgs(
  params: Pick<SendPrepareParams, 'inputDirectory' | 'recipientGroupTagIds' | 'ccGroupTagIds' | 'subject' | 'text' | 'html' | 'commonAttachments'>,
): Record<string, unknown> {
  const args: Record<string, unknown> = {
    inputDirectory: params.inputDirectory ?? '',
    recipientGroupTagIds: params.recipientGroupTagIds ?? [],
    subject: params.subject,
  }
  putStrings(args, 'ccGroupTagIds', params.ccGroupTagIds)
  putText(args, 'text', params.text)
  putText(args, 'html', params.html)
  putStrings(args, 'commonAttachments', params.commonAttachments)
  return args
}

/** send_prepare (batch) = the batch_preview params verbatim + mode + accountId, so the
 * prepare call is byte-identical to the preview the user just saw (R36). Single mode adds
 * the direct recipient fields instead. */
function sendPrepareArgs(params: SendPrepareParams): Record<string, unknown> {
  if (params.mode === 'batch') {
    return { ...batchArgs(params), mode: 'batch', accountId: params.accountId }
  }
  const args: Record<string, unknown> = { mode: 'single', accountId: params.accountId, subject: params.subject }
  putText(args, 'text', params.text)
  putText(args, 'html', params.html)
  putStrings(args, 'to', params.to)
  putStrings(args, 'cc', params.cc)
  putStrings(args, 'recipientTagIds', params.recipientTagIds)
  return args
}
