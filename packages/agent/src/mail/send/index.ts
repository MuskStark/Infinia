/**
 * Email send engine (specs/mail S-28, cards R17–R19): the pure half of the
 * confirmation-first send pipeline — HTML sanitising with plain-text
 * extraction, message validation with recipient normalisation, and the
 * deterministic plan computation. No I/O of any kind: the adapters layer
 * hosts these as the `email` built-in server's send tools.
 */

export { htmlToText, sanitizeHtml } from './sanitize.js'

export { ccMinusTo, normaliseAddresses, validateMessage } from './validate.js'
export type { MessageValidationError, RawMessageInput } from './validate.js'

export { SKIPPED_TAG_REASON, parseAttachmentTag, planBatch, planByTags, planSingle } from './plan.js'
export type {
  BatchMessage,
  BatchPlan,
  BatchPlanInput,
  MessageTemplate,
  PlanContact,
  PlanTag,
  PlannedEmail,
} from './plan.js'
