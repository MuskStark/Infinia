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
import type { ToolResult } from './result.js'

/** One recorded model call the host replays to us via tool-input/tool-result (S-07 R27). */
export interface InitialCall {
  tool: string
  input: Record<string, unknown>
  result: ToolResult | null
}

/**
 * Everything the mail App may do goes through this one interface, so tests substitute a fake.
 * Tool calls go through the official MCP App bridge only — never fetch, never hand-rolled postMessage.
 */
export interface BridgeClient {
  /** The ui/initialize handshake is done. */
  ready: boolean
  locale: 'zh' | 'en'
  theme: 'light' | 'dark'
  /** First host-replayed tool-input/tool-result pair, when the App card opened on a model call. */
  initial?: InitialCall | null
  accountList(): Promise<ToolResult>
  accountSave(params: AccountSaveParams): Promise<ToolResult>
  accountDelete(id: string): Promise<ToolResult>
  accountSetDefault(id: string): Promise<ToolResult>
  accountTestSmtp(accountId: string): Promise<ToolResult>
  accountTestImap(accountId: string): Promise<ToolResult>
  contactsQuery(params: ContactsQueryParams): Promise<ToolResult>
  contactSave(params: ContactSaveParams): Promise<ToolResult>
  contactDelete(id: string): Promise<ToolResult>
  tagsList(): Promise<ToolResult>
  tagSave(tag: { id?: string; name: string }): Promise<ToolResult>
  tagDelete(id: string): Promise<ToolResult>
  tagsAssign(contactIds: string[], tagIds: string[]): Promise<ToolResult>
  contactsImportPreview(params: ContactsImportParams): Promise<ToolResult>
  contactsImportCommit(params: ContactsImportParams): Promise<ToolResult>
  batchPreview(params: BatchParams): Promise<ToolResult>
  sendPrepare(params: SendPrepareParams): Promise<ToolResult>
  sendConfirm(confirmationId: string): Promise<ToolResult>
  sendReject(confirmationId: string): Promise<ToolResult>
  sendStatus(confirmationId: string): Promise<ToolResult>
  recordsQuery(params: RecordsQueryParams): Promise<ToolResult>
  imapFolders(accountId: string): Promise<ToolResult>
  archiveStart(params: ArchiveStartParams): Promise<ToolResult>
  archiveStatus(jobId: string, cursor?: number): Promise<ToolResult>
  archiveCancel(jobId: string): Promise<ToolResult>
  archiveQuery(params: ArchiveQueryParams): Promise<ToolResult>
  archiveDetail(id: string): Promise<ToolResult>
  /** The host declared `infinia/pick-path` (specs/excel R36): the native pickers are offered. */
  canPickPath: boolean
  /** Asks the host to open the native picker; the chosen absolute path, or null when cancelled or unavailable. */
  pickPath(kind: 'file' | 'directory', accept?: string[]): Promise<string | null>
  /** ui/message with a draft for the input box; rejects when the user declines. */
  tellAssistant(text: string): Promise<void>
}
