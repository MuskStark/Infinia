// MCP client adapters (S-07, card R2.4): transports, connection lifecycle,
// the McpPort implementation and the one-shot probe. Built-in server hosting
// (R31, 〔2026-12-10〕) rides the same lifecycle via registerBuiltin.
export { McpClientAdapter } from './adapter.js'
export { McpConnection } from './connection.js'
export type { ConnectionHost, ConnectionOptions } from './connection.js'
export {
  JsonRpcClient,
  McpCancelledError,
  McpClosedError,
  McpHandlerError,
  McpRequestTimeoutError,
  McpRpcError,
  McpVersionMismatchError,
  MCP_PROTOCOL_VERSION,
  SUPPORTED_PROTOCOL_VERSIONS,
} from './json-rpc.js'
export { probeMcpServer } from './probe.js'
export { defaultCreateTransport, buildTransport } from './transports.js'
export type { McpConnectionConfig, McpAdapterOptions, BuiltinServerDefinition } from './types.js'
export { CONNECT_TIMEOUT_MS, CALL_TIMEOUT_MS, RECONNECT_INITIAL_MS, RECONNECT_MAX_MS } from './types.js'

// Card R6.3b (S-23): the built-in `excel` MCP server — the Excel engine as
// four tools plus the wizard App resource, hosted via registerBuiltin.
export { createExcelBuiltinDefinition, EXCEL_RESOURCE_URI, EXCEL_SERVER_ID } from './builtin/excel-server.js'
export type { ExcelBuiltinOptions } from './builtin/excel-server.js'

// specs/mail (S-28): the built-in `email` MCP server — the domain cards'
// modules behind one hosted shell plus the `ui://email/app` resource, with
// the shared plumbing (strict envelopes, answer shapes, the MailStore and
// the coded error surface) the later mail cards implement against.
export { createEmailBuiltinDefinition, EMAIL_APP_MIME, EMAIL_RESOURCE_URI, EMAIL_SERVER_ID } from './builtin/email/index.js'
export type { EmailBuiltinOptions } from './builtin/email/index.js'
export {
  EmailError,
  MailStore,
  MAIL_ACCOUNTS_KEY,
  MAIL_TAGS_KEY,
  MAIL_CONTACTS_KEY,
  MAIL_SENDS_KEY,
  MAIL_SENT_LOG_KEY,
  MAIL_ARCHIVE_KEY,
  emailErrorResult,
  mapPortError,
  ok,
  parseArguments,
  rootFor,
  uiMeta,
} from './builtin/email/index.js'
// specs/mail 归档卡 (R25–R29): the archive card's job registry and module.
export {
  EMAIL_JOB_KEEP_MS,
  EMAIL_JOB_LOG_RING_SIZE,
  EmailJobRegistry,
  createEmailArchiveModule,
} from './builtin/email/index.js'
// specs/mail 发送卡 (R17–R24): the send pipeline's tools, records query and
// the host-start stale-send sweep.
export {
  createEmailSendModule,
  createEmailRecordsModule,
  reconcileStaleSends,
  sendBootstrap,
  countsFromLogs,
} from './builtin/email/index.js'
// specs/mail 联系人卡 (R1–R16): the accounts, contacts/tags and import cards.
export {
  createEmailAccountModule,
  createEmailContactsModule,
  createEmailImportModule,
} from './builtin/email/index.js'
export type { TerminalCounts, ConfirmationSummaryRow, SummaryMessage } from './builtin/email/index.js'
export type {
  EmailArchiveModule,
  EmailArchiveModuleOptions,
  EmailErrorCode,
  EmailJobRegistryOptions,
  EmailJobRun,
  EmailJobStatus,
  EmailJobStatusView,
  EmailServiceContext,
  EmailToolAnnotations,
  EmailToolDefinition,
  EmailToolInputSchema,
  EmailToolModule,
  RootedPath,
} from './builtin/email/index.js'

// specs/qrsync (S-27): the built-in `qrsync` MCP server — the offline
// QR-transfer engine as nine tools plus the App resource.
export { createQrsyncBuiltinDefinition, QRSYNC_RESOURCE_URI, QRSYNC_SERVER_ID } from './builtin/qrsync-server.js'
export type { QrsyncBuiltinOptions } from './builtin/qrsync-server.js'
export { qrsyncReachesOutside } from './builtin/qrsync-handlers.js'

// specs/happylearning (S-29): the built-in `learning` MCP server — the
// read-only Learning Progress viewer: config and sealed-PASSKEY management
// (app-only, the model never handles the PASSKEY), progress, the course
// list and the course detail over the `LearningPort`. The generic plumbing
// names (`ok`, `parseArguments`, `uiMeta`) stay on the email section; the
// learning-specific ones export here.
export {
  createLearningBuiltinDefinition,
  handleLearningTool,
  LEARNING_APP_MIME,
  LEARNING_CONFIG_KEY,
  LEARNING_PASSKEY_KEY,
  LEARNING_RESOURCE_URI,
  LEARNING_SERVER_ID,
  LEARNING_TOOLS,
  LearningToolError,
  learningErrorResult,
  learningReachesOutside,
  sdkToolOf,
} from './builtin/learning/index.js'
export type { LearningToolContext } from './builtin/learning/index.js'
export type {
  LearningBuiltinOptions,
  LearningShellErrorCode,
  LearningToolAnnotations,
  LearningToolDefinition,
  LearningToolInputSchema,
} from './builtin/learning/index.js'
