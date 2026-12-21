/**
 * Mail domain engine (specs/mail S-28): the pure rules the Email Center's
 * built-in tools run — no I/O, everything arrives through the callers' ports.
 * This barrel is shared by the domain cards: the archive card contributes
 * the `archive/` folder; the send and contacts cards add theirs alongside.
 */

export {
  ARCHIVE_FILE_NAME_MAX_BYTES,
  archiveFileName,
  archiveRelativePath,
  folderDirectoryName,
  isStartAfterEnd,
  safeSubjectOf,
} from './archive/filename.js'

export {
  ARCHIVE_QUERY_DEFAULT_LIMIT,
  ARCHIVE_QUERY_MAX_LIMIT,
  queryArchive,
} from './archive/search.js'
export type { ArchiveQueryFilter, ArchiveQueryRecord } from './archive/search.js'

// The send engine (specs/mail R17–R19, send-pipeline card): HTML sanitising,
// message validation, recipient normalisation and the three plan modes.
export {
  SKIPPED_TAG_REASON,
  ccMinusTo,
  htmlToText,
  normaliseAddresses,
  parseAttachmentTag,
  planBatch,
  planByTags,
  planSingle,
  sanitizeHtml,
  validateMessage,
} from './send/index.js'
export type {
  BatchMessage,
  BatchPlan,
  BatchPlanInput,
  MessageTemplate,
  MessageValidationError,
  PlanContact,
  PlanTag,
  PlannedEmail,
  RawMessageInput,
} from './send/index.js'

// The contacts card (specs/mail R1–R16): account field validation and the
// server-config builder, address normalization, and the contact-import
// engine (CSV / workbook readers, alias mapping, tag splitting, planning).
export {
  ACCOUNT_SECURITIES,
  accountServerConfig,
  validateAccountFields,
  type AccountFieldCheck,
  type AccountFieldCode,
  type AccountFieldProblem,
  type AccountFieldsInput,
  type AccountServerFields,
  type NormalizedAccountFields,
} from './contacts/account.js'

export { normalizeEmailAddress, normalizeOptionalText } from './contacts/addresses.js'

export * from './contacts/import/index.js'
