/**
 * The mail transport adapters (specs/mail S-28 依赖): the secret box (R2),
 * the nodemailer SMTP half and the ImapFlow IMAP half of the `MailPort`, and
 * the combined port the composition root builds. Exported from the package
 * index as the mail section.
 */

export { createFileKeySecretBox } from './secret-box.js'
export {
  buildSmtpOptions,
  createNodemailerMailPort,
  type BuiltSmtpOptions,
  type SmtpSendMessage,
  type MailSmtpTransport,
  type MailSmtpTransportFactory,
} from './smtp.js'
export {
  buildImapClientOptions,
  createImapFlowMailPort,
  flattenFolders,
  metaFromParsed,
  rangeToSearchQuery,
  type ImapClientFactory,
  type ImapClientOptions,
  type ImapFetchMessage,
  type ImapFlowClient,
  type ImapListEntry,
  type ImapSearchQuery,
} from './imap.js'

import type { MailPort } from '@infinia/v2-protocol'

import { createImapFlowMailPort, defaultClientFactory, type ImapClientFactory } from './imap.js'
import { createNodemailerMailPort, defaultTransportFactory, type MailSmtpTransportFactory } from './smtp.js'

/**
 * The full node `MailPort` (specs/mail S-28): nodemailer for SMTP, ImapFlow +
 * mailparser for IMAP. Both halves are injectable for tests; production
 * callers omit the factories.
 */
export function createNodeMailPort(
  createTransport: MailSmtpTransportFactory = defaultTransportFactory,
  createClient: ImapClientFactory = defaultClientFactory,
): MailPort {
  return {
    ...createNodemailerMailPort(createTransport),
    ...createImapFlowMailPort(createClient),
  }
}
