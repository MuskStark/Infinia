import { join } from 'node:path'

import { isAbsolutePath } from '@infinia/v2-agent'
import type { McpBuiltinDefinition } from '@infinia/v2-agent'
import {
  createEmailAccountModule,
  createEmailArchiveModule,
  createEmailBuiltinDefinition,
  createEmailContactsModule,
  createEmailImportModule,
  createEmailRecordsModule,
  createEmailSendModule,
  createFileKeySecretBox,
  createNodeMailPort,
  EMAIL_SERVER_ID,
  sendBootstrap,
} from '@infinia/v2-adapters'

import type { BuiltinContext, BuiltinEntry } from './types.js'

/**
 * The built-in `email` server (specs/mail 接口, S-07 R31): the hosted shell —
 * the domain cards' modules (send pipeline, records, archive) hang off
 * `modules`. It carries the node mail port (nodemailer + ImapFlow), the
 * AES-256-GCM key-file secret box under `<dataDir>/mail/credential.key`, and
 * the built Email Center App HTML as `ui://email/app`; the R23 stale-send
 * sweep rides `bootstrap`.
 */

/** The single path argument fields an email tool may carry. */
const PATH_FIELDS = ['path', 'inputDirectory', 'outputDirectory', 'sourceFile'] as const

/** The list-of-paths argument fields (specs/excel R37 判 `outside`). */
const LIST_FIELDS = ['attachments', 'commonAttachments'] as const

function recordOf(args: unknown): Record<string, unknown> {
  return typeof args === 'object' && args !== null && !Array.isArray(args) ? (args as Record<string, unknown>) : {}
}

/**
 * The `email` builtin's `reachesOutside` declaration (specs/excel R37 shape,
 * reused for mail): a call reaches outside the workspace as soon as one of
 * its path arguments — `path`, `inputDirectory`, `outputDirectory`,
 * `sourceFile`, or any element of `attachments` / `commonAttachments` — is
 * absolute. Every email tool follows the same rule.
 */
export function emailReachesOutside(tool: string, args: unknown): boolean {
  void tool
  const fields = recordOf(args)
  for (const field of PATH_FIELDS) {
    const value = fields[field]
    if (typeof value === 'string' && isAbsolutePath(value)) return true
  }
  for (const field of LIST_FIELDS) {
    const value = fields[field]
    if (
      Array.isArray(value) &&
      value.some((item) => typeof item === 'string' && isAbsolutePath(item))
    ) {
      return true
    }
  }
  return false
}

/** The built-in `email` server (specs/mail, card 邮件后端基础). */
export function mailBuiltin(context: BuiltinContext): BuiltinEntry {
  return {
    id: EMAIL_SERVER_ID,
    name: 'Email Center',
    reachesOutside: emailReachesOutside,
    definition: createEmailBuiltinDefinition({
      // The domain cards add their EmailToolModules here: the send pipeline
      // (specs/mail R17–R24), the IMAP archive (R25–R29) and the accounts,
      // contacts/tags and import cards (R1–R16).
      modules: [
        createEmailAccountModule(),
        createEmailContactsModule(),
        createEmailImportModule(),
        createEmailSendModule(),
        createEmailRecordsModule(),
        createEmailArchiveModule({ clock: context.clock }),
      ],
      // R23: the host-start stale-send sweep runs before the server connects.
      bootstrap: [sendBootstrap],
      mail: createNodeMailPort(),
      secrets: createFileKeySecretBox(join(context.dataDir ?? process.cwd(), 'mail', 'credential.key')),
      fs: context.fs,
      store: context.store,
      clock: context.clock,
      logger: context.logger,
      resolveWorkspaceRoot: context.resolveWorkspaceRoot,
      uiHtml: context.uiHtmlOverride ?? context.appBundle('mail'),
      appVersion: context.version,
    }),
  }
}
