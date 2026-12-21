/**
 * The built-in `email` server (specs/mail 接口, S-07 R31): the shell the
 * domain cards' modules plug into. The shell's public surface — the
 * definition factory, the module contract, the shared plumbing, the store
 * and the error surface — is exported here and re-exported from the package
 * index as the email section.
 */

export { EmailError, type EmailErrorCode } from './email-errors.js'
export { MailStore, MAIL_ACCOUNTS_KEY, MAIL_TAGS_KEY, MAIL_CONTACTS_KEY, MAIL_SENDS_KEY, MAIL_SENT_LOG_KEY, MAIL_ARCHIVE_KEY } from './email-store.js'
export {
  EMAIL_APP_MIME,
  EMAIL_RESOURCE_URI,
  EMAIL_SERVER_ID,
  emailErrorResult,
  mapPortError,
  ok,
  parseArguments,
  uiMeta,
  type EmailToolAnnotations,
  type EmailToolDefinition,
  type EmailToolInputSchema,
  type EmailToolModule,
} from './email-tools.js'
export { rootFor, type EmailServiceContext, type RootedPath } from './email-context.js'
export { createEmailBuiltinDefinition, type EmailBuiltinOptions } from './email-server.js'
// 归档卡 (specs/mail R25–R29): the IMAP archive card — the background job
// registry and the module behind imap_folders, archive_start/status/cancel
// and archive_query/detail.
export {
  EMAIL_JOB_KEEP_MS,
  EMAIL_JOB_LOG_RING_SIZE,
  EmailJobRegistry,
} from './email-jobs.js'
export type { EmailJobRegistryOptions, EmailJobRun, EmailJobStatus, EmailJobStatusView } from './email-jobs.js'
export { createEmailArchiveModule } from './email-archive-module.js'
export type { EmailArchiveModule, EmailArchiveModuleOptions } from './email-archive-module.js'
// 发送卡 (specs/mail R17–R24): the send pipeline card — the five send tools,
// the records query, and the host-start stale-send sweep as the bootstrap.
export { createEmailSendModule } from './email-send-module.js'
export { createEmailRecordsModule } from './email-records-module.js'
export { reconcileStaleSends, sendBootstrap, countsFromLogs } from './email-send-delivery.js'
export type { TerminalCounts } from './email-send-delivery.js'
export type { ConfirmationSummaryRow, SummaryMessage } from './email-send-summary.js'
// 联系人卡 (specs/mail R1–R16): the accounts, contacts/tags and import cards —
// account CRUD and connection tests, contact/tag CRUD and assignment, and
// the two-step CSV/XLSX contact import.
export { createEmailAccountModule } from './email-account-module.js'
export { createEmailContactsModule } from './email-contacts-module.js'
export { createEmailImportModule } from './email-import-module.js'
