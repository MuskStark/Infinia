import type { AccountRecord, ContactRecord, SendTaskRecord, SentLogRecord, TagRecord } from './email-types.js'

/**
 * The store documents of the email domain (specs/mail 与来源实现的差异 first
 * bullet): one JSON document per `MailStore` collection. The stored shapes in
 * `email-types.ts` are object type aliases, so the arrays carry the implicit
 * index signature `MailStore.read`/`update` require of their documents.
 */

/** The `mail.accounts` document. */
export type AccountsDocument = AccountRecord[]
/** The `mail.tags` document. */
export type TagsDocument = TagRecord[]
/** The `mail.contacts` document. */
export type ContactsDocument = ContactRecord[]
/** The `mail.sends` document: the confirmation state machine (R20–R23). */
export type SendsDocument = SendTaskRecord[]
/** The `mail.sentLog` document: the append-only audit (R22). */
export type SentLogDocument = SentLogRecord[]

/** The empty document every collection reads as when the key is missing. */
export const EMPTY_ACCOUNTS: AccountsDocument = []
/** The empty tag document. */
export const EMPTY_TAGS: TagsDocument = []
/** The empty contact document. */
export const EMPTY_CONTACTS: ContactsDocument = []
/** The empty sends document. */
export const EMPTY_SENDS: SendsDocument = []
/** The empty sent-log document. */
export const EMPTY_SENT_LOG: SentLogDocument = []
