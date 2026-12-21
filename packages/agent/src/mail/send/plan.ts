import { ccMinusTo, normaliseAddresses } from './validate.js'

/**
 * The send planner (specs/mail R18, R19, E8): pure, deterministic plan
 * computation — the server lists directories and loads contacts/tags through
 * its ports and hands them in as plain data, so this module does no I/O and
 * sends nothing. One message per plan entry; `group` names the confirmation
 * row's per-message group (`Message N` for single and by-contact-tags, the
 * attachment tag for batches).
 */

/** One message of a plan: exactly what a confirmation will send. */
export interface PlannedEmail {
  /** `Message N` for single and by-contact-tags, the attachment tag for batches. */
  group: string
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  text: string
  html: string
  attachments: string[]
}

/** The shared template of a prepare: body, subject, cc/bcc and attachments. */
export interface MessageTemplate {
  subject: string
  cc: readonly string[]
  bcc: readonly string[]
  text: string
  html: string
  attachments: readonly string[]
}

/** A loaded contact reduced to what the planner needs. */
export interface PlanContact {
  email: string
  tagIds: readonly number[]
}

/** A loaded tag reduced to what the planner needs. */
export interface PlanTag {
  id: number
  name: string
}

/**
 * Plans the `single` mode's direct variant (R18): one message carrying every
 * normalised direct recipient; cc minus to (E9).
 */
export function planSingle(input: MessageTemplate & { to: readonly string[] }): PlannedEmail[] {
  const to = normaliseAddresses(input.to)
  return [
    {
      group: 'Message 1',
      to,
      cc: ccMinusTo(input.cc, input.to),
      bcc: normaliseAddresses(input.bcc),
      subject: input.subject,
      text: input.text,
      html: input.html,
      attachments: [...input.attachments],
    },
  ]
}

/**
 * Plans the `single` mode's by-contact-tags variant (R18): one private
 * message per member of any of the tags, template cc/bcc and attachments
 * preserved. Empty tag ids or no matching member plan zero messages.
 */
export function planByTags(
  input: MessageTemplate & { contacts: readonly PlanContact[]; recipientTagIds: readonly number[] },
): PlannedEmail[] {
  const wanted = new Set(input.recipientTagIds)
  const members = input.contacts.filter((contact) => contact.tagIds.some((id) => wanted.has(id)))
  const recipients = normaliseAddresses(members.map((contact) => contact.email))
  const cc = normaliseAddresses(input.cc)
  const bcc = normaliseAddresses(input.bcc)
  return recipients.map((recipient, index) => ({
    group: `Message ${index + 1}`,
    to: [recipient],
    cc: [...cc],
    bcc: [...bcc],
    subject: input.subject,
    text: input.text,
    html: input.html,
    attachments: [...input.attachments],
  }))
}

/** One planned batch message before the server turns paths absolute. */
export interface BatchMessage {
  attachmentTag: string
  to: string[]
  cc: string[]
  /** The tag's file names, in name order. */
  tagAttachments: string[]
  /** The common attachments, verbatim as the caller passed them. */
  commonAttachments: string[]
}

/** The full batch plan (R19): messages plus what did not make it. */
export interface BatchPlan {
  messages: BatchMessage[]
  /** Files with no parsable attachment tag. */
  ignoredFiles: string[]
  /** Tags with no primary recipients. */
  skippedTags: Array<{ attachmentTag: string; reason: string }>
}

/** The inputs `planBatch` reads; `files` are regular-file names, name-sorted. */
export interface BatchPlanInput {
  contacts: readonly PlanContact[]
  tags: readonly PlanTag[]
  files: readonly string[]
  recipientGroupTagIds: readonly number[]
  ccGroupTagIds: readonly number[]
  commonAttachments: readonly string[]
}

export const SKIPPED_TAG_REASON = 'No primary recipients'

/**
 * The attachment tag of a file name (R19): the text between the last `_`
 * before the final `.` and the final `.` — `report_East.pdf` gives `East`,
 * `quarter_region_West.pdf` gives `West`. Files without an extension, a
 * `_` before it, or a non-empty span have no tag.
 */
export function parseAttachmentTag(fileName: string): string | null {
  const dot = fileName.lastIndexOf('.')
  if (dot <= 0) return null
  const underscore = fileName.lastIndexOf('_', dot - 1)
  if (underscore < 0) return null
  const tag = fileName.slice(underscore + 1, dot)
  return tag === '' ? null : tag
}

/**
 * Plans the `batch` mode (R19, E8): files group by attachment tag in name
 * order; for each tag `to` is the contacts carrying that tag (tag name
 * lowercased equal) and any of the recipient group tags, `cc` the same over
 * the cc group tags minus anyone in `to`; a tag with an empty `to` lands in
 * `skippedTags`. Unparsable files land in `ignoredFiles`.
 */
export function planBatch(input: BatchPlanInput): BatchPlan {
  const byTag = new Map<string, string[]>()
  const ignoredFiles: string[] = []
  for (const file of input.files) {
    const tag = parseAttachmentTag(file)
    if (tag === null) {
      ignoredFiles.push(file)
      continue
    }
    const files = byTag.get(tag)
    if (files === undefined) byTag.set(tag, [file])
    else files.push(file)
  }

  const recipientGroups = new Set(input.recipientGroupTagIds)
  const ccGroups = new Set(input.ccGroupTagIds)
  const messages: BatchMessage[] = []
  const skippedTags: BatchPlan['skippedTags'] = []

  for (const [tag, tagFiles] of byTag) {
    const key = tag.toLowerCase()
    const tagIds = new Set(
      input.tags.filter((entry) => entry.name.toLowerCase() === key).map((entry) => entry.id),
    )
    const carriesTag = (contact: PlanContact): boolean =>
      contact.tagIds.some((id) => tagIds.has(id))
    const to = normaliseAddresses(
      input.contacts
        .filter((contact) => carriesTag(contact) && contact.tagIds.some((id) => recipientGroups.has(id)))
        .map((contact) => contact.email),
    )
    if (to.length === 0) {
      skippedTags.push({ attachmentTag: tag, reason: SKIPPED_TAG_REASON })
      continue
    }
    const toKeys = new Set(to.map((address) => address.toLowerCase()))
    const cc = normaliseAddresses(
      input.contacts
        .filter((contact) => carriesTag(contact) && contact.tagIds.some((id) => ccGroups.has(id)))
        .map((contact) => contact.email)
        .filter((email) => !toKeys.has(email.trim().toLowerCase())),
    )
    messages.push({
      attachmentTag: tag,
      to,
      cc,
      tagAttachments: tagFiles,
      commonAttachments: [...input.commonAttachments],
    })
  }

  return { messages, ignoredFiles, skippedTags }
}
