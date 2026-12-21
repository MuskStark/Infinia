// Empty module: the @infinia/adapters skeleton ships no behaviour yet (card R0.5).
export {}

// Card R2.3: storage, filesystem and exec adapters.
export { AdapterError } from './errors.js'
export { createNodeBackgroundExecPort, createNodeExecPort, createNodeTaskOutputReader } from './exec/index.js'
export { createNodeFsPort } from './fs/index.js'
export { createFsSnapshotStore } from './fs/index.js'
export { STORAGE_MIGRATIONS } from './storage/migrations.js'
export type { StorageMigration } from './storage/migrations.js'
export { migrate, migrateDownAll } from './storage/migrator.js'
export type { SqliteDatabase } from './storage/migrator.js'
// specs/projects (card P1): the KV-backed project store over the shared
// SQLite store's key-value half (`projects/` prefix, no new table).
export { KvProjectStore, PROJECT_KEY_PREFIX } from './storage/project-store.js'
export { createSqliteStore, SqliteStore } from './storage/store.js'

// Card 核心补全: the HTTP port implementation (moved from the composition
// root) and the filesystem `UploadStore` behind the upload service.
export { createNodeHttpPort } from './http/index.js'
export { createFileUploadStore, FileUploadStore } from './uploads/upload-store.js'

// Card 大结果落盘 (specs/tools/SPEC.md R22): the filesystem `ArtifactPort`
// behind the tool runner's over-budget output persistence.
export { createNodeArtifactPort } from './artifact/artifact-store.js'

// Card R2.2: chat provider adapters (S-06; 2026-12-03 改 — AI SDK transport,
// registry-derived catalog). Wire-format ports, retry, catalog.
export {
  createChatPort,
  listProviderModels,
  type ChatPortConfig,
  type ChatPortDeps,
  MODEL_CATALOG,
  MODEL_CATALOG_DEFAULTS,
  DEFAULT_CONTEXT_WINDOW,
  DEFAULT_MAX_OUTPUT,
  limitsFor,
  type ModelCatalog,
  type ModelLimits,
  UpstreamError,
  UpstreamErrorCodes,
  type UpstreamCode,
} from './chat/index.js'

// Card R2.6 (S-08): the two shipped builtin skills. The markdown travels with
// the source tree; the composition root resolves the directory at runtime via
// `builtinSkillsRoot()` (or its own carried copy) and passes it as the
// `SkillService` `builtinRoot`.
export { builtinSkillsRoot } from './skills-builtin/root.js'

// Card R2.8c (S-10): the three shipped workflow templates, served by
// `GET /workflows/templates` through the composition root's WorkflowService.
export { WORKFLOW_TEMPLATE_CATALOG, workflowTemplateGraphs } from './workflow-templates/index.js'

// Card R2.4 (S-07): the MCP client — three transports, the resident
// connection lifecycle and the `McpPort` implementation.
export { McpClientAdapter } from './mcp/index.js'
export {
  buildTransport,
  CALL_TIMEOUT_MS,
  CONNECT_TIMEOUT_MS,
  createExcelBuiltinDefinition,
  createQrsyncBuiltinDefinition,
  defaultCreateTransport,
  EXCEL_RESOURCE_URI,
  EXCEL_SERVER_ID,
  JsonRpcClient,
  McpCancelledError,
  McpClosedError,
  McpHandlerError,
  McpRequestTimeoutError,
  McpRpcError,
  McpVersionMismatchError,
  MCP_PROTOCOL_VERSION,
  probeMcpServer,
  QRSYNC_RESOURCE_URI,
  QRSYNC_SERVER_ID,
  qrsyncReachesOutside,
  RECONNECT_INITIAL_MS,
  RECONNECT_MAX_MS,
} from './mcp/index.js'
export type {
  ExcelBuiltinOptions,
  McpAdapterOptions,
  McpConnectionConfig,
  QrsyncBuiltinOptions,
} from './mcp/index.js'

// specs/mail (S-28, S-07 R31): the built-in `email` MCP server shell — the
// domain cards' modules plug into `createEmailBuiltinDefinition` through the
// `EmailToolModule` contract; the store, error surface and plumbing the
// later mail cards implement against ride the same export.
export { createEmailBuiltinDefinition, EMAIL_APP_MIME, EMAIL_RESOURCE_URI, EMAIL_SERVER_ID } from './mcp/index.js'
export type { EmailBuiltinOptions } from './mcp/index.js'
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
} from './mcp/index.js'
// specs/mail 归档卡 (R25–R29): the IMAP archive card — job registry and module.
export { EMAIL_JOB_KEEP_MS, EMAIL_JOB_LOG_RING_SIZE, EmailJobRegistry, createEmailArchiveModule } from './mcp/index.js'
// specs/mail 发送卡 (R17–R24): the send pipeline's tools, records query and
// the host-start stale-send sweep.
export {
  createEmailSendModule,
  createEmailRecordsModule,
  reconcileStaleSends,
  sendBootstrap,
  countsFromLogs,
} from './mcp/index.js'
// specs/mail 联系人卡 (R1–R16): the accounts, contacts/tags and import cards.
export {
  createEmailAccountModule,
  createEmailContactsModule,
  createEmailImportModule,
} from './mcp/index.js'
export type { TerminalCounts, ConfirmationSummaryRow, SummaryMessage } from './mcp/index.js'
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
} from './mcp/index.js'

// specs/happylearning (S-29): the built-in `learning` MCP server — the
// read-only Learning Progress viewer (configuration, sealed PASSKEY,
// progress, lessons, lesson detail) plus the reaches-outside declaration the
// composition root forwards to the directory service. The generic plumbing
// names (`ok`, `parseArguments`, `uiMeta`) stay on the email section.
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
} from './mcp/index.js'
export type { LearningToolContext } from './mcp/index.js'
export type {
  LearningBuiltinOptions,
  LearningShellErrorCode,
  LearningToolAnnotations,
  LearningToolDefinition,
  LearningToolInputSchema,
} from './mcp/index.js'

// Card C16 (specs/hooks/SPEC.md): the `HooksPort` implementation — argv
// spawn without a shell, stdin JSON, stdout decision parsing, stderr cap,
// timeout/abort kill.
export { createNodeHooksPort } from './hooks/index.js'

// Card R2.11b (S-14 R21–R26): log adapters — the stderr logger migrated from
// the composition root, the dual-write logger (stderr + rotating JSONL file
// under `<dataDir>/logs`) and the file `LogSource` behind the agent core's
// LogService.
export {
  createDualLogger,
  createFileLogSource,
  createStdLogger,
  LOG_FILE_NAME,
  LOG_MAX_BYTES,
  LOG_MESSAGE_MAX_CHARS,
  LOG_ROTATED_NAME,
  TRUNCATION_SUFFIX,
} from './logs/index.js'
export type { DualLoggerOptions, FileLogSourceOptions } from './logs/index.js'

// Card R10.7 (specs/store S-12, specs/account S-24): the SQLite document
// store implementing the cloud `CloudStore` port.
export { createSqliteDocStore, SqliteDocStore } from './cloud-storage/index.js'

// Card R10.8 (specs/account R1/R13, specs/store R16–R18): the cloud support
// adapters — scrypt password hashing, the SMTP and log mailers, the Ed25519
// store signer with its key file, the package blob store, hashing/verification
// helpers and the random byte source.
export {
  createFileBlobStore,
  createLogMailer,
  createSmtpMailer,
  decodeEd25519PublicKey,
  loadOrCreateEd25519Signer,
  nodeByteSource,
  ScryptPasswordHasher,
  sha256Of,
  verifyEd25519,
} from './cloud/index.js'
export type { SmtpMailInput, SmtpTransport, SmtpTransportFactory } from './cloud/index.js'

// Card R10.9 (specs/store S-12 R2–R3, specs/account S-24): the local-side
// store transport (guarded HTTP with the private-address policy, local
// package reader) and the account I/O adapters (cloud OAuth client, AES-GCM
// credential file, loopback callback listener). `sha256Of` / `verifyEd25519`
// stay exported once, from the cloud section above.
export { createCloudAccountClient, createFileCredentialStore, createLoopbackListener } from './account/index.js'
export type { CloudAccountClientDeps, CloudEndpoint } from './account/index.js'
export { CREDENTIALS_FILE_NAME, CREDENTIALS_KEY_NAME } from './account/index.js'
export { createGuardedHttp, readLocalPackage } from './store/index.js'
export type {
  GuardedHttpOptions,
  GuardedLookup,
  GuardedRequestFactory,
  GuardedRequestHandle,
  GuardedRequestOptions,
  GuardedResponseStream,
  ResolvedAddress,
} from './store/index.js'

// 数据设置接线卡 (specs/settings R41, 2026-12-13): the data-domain adapters —
// the store-method ZIP codec (the backup archive format) and the WebDAV /
// 坚果云 backup transport over the injected fetch.
export {
  createWebDavTransport,
} from './data/index.js'
export { createZipCodec, crc32, packZip, unpackZip, ZIP_MAGIC } from './data/index.js'

// Card C2 (specs/computer S-26): the `ComputerPort` adapter over the upstream
// `@cherrystudio/computer-use` runtime — the lazy client lifecycle, the
// platform matrix (R5), the screenshot ladder (R11) and the wire-type
// mapping with the R15 error rules.
export { createComputerPort } from './computer/index.js'
export type { ComputerPortDeps, ComputerRuntimeClient, ObserveStateInput } from './computer/index.js'

// specs/mail (S-28, 依赖): the mail transport adapters — the AES-256-GCM key
// file secret box, the nodemailer SMTP half and the ImapFlow IMAP half of the
// `MailPort`, and the combined port the composition root builds.
export { createFileKeySecretBox } from './mail/index.js'
export { createNodeMailPort, createNodemailerMailPort, createImapFlowMailPort } from './mail/index.js'
export type {
  BuiltSmtpOptions,
  ImapClientFactory,
  ImapClientOptions,
  ImapFetchMessage,
  ImapFlowClient,
  ImapListEntry,
  ImapSearchQuery,
  SmtpSendMessage,
  MailSmtpTransport,
  MailSmtpTransportFactory,
} from './mail/index.js'

// specs/happylearning (S-29): the `LearningPort` implementation — one HTTP
// round-trip over fetch with `redirect: 'manual'` (a 302 comes back, not
// followed) and the platform charset decoding (declared charset, else strict
// UTF-8, else GB18030).
export { LEARNING_DEFAULT_TIMEOUT_MS, createNodeLearningPort } from './learning/index.js'
export type { NodeLearningPortOptions } from './learning/index.js'
