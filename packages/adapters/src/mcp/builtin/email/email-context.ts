import { addressPath } from '@infinia/v2-agent'
import type { Clock, FsPort, Logger, MailPort, SecretPort } from '@infinia/v2-protocol'

import { EmailError } from './email-errors.js'
import type { MailStore } from './email-store.js'

/**
 * The service context the built-in `email` server hands every domain-card
 * handler (specs/mail S-28): the persistence layer, the mail and secret
 * ports, the filesystem, the clock and logger, and the per-call workspace
 * resolver. `rootFor` does the R1 修订 path addressing the excel server uses:
 * an absolute path brings the root of its own filesystem and needs no
 * workspace; a relative path resolves under the call's session workspace and
 * fails with `WORKSPACE_UNAVAILABLE` when there is none.
 */

/** Everything a domain-card handler may touch, built fresh per call. */
export interface EmailServiceContext {
  /** The email domain's persistence layer (one JSON document per collection). */
  store: MailStore
  /** The SMTP/IMAP transport (specs/mail S-28 `ports/mail.ts`). */
  mail: MailPort
  /** Sealed credential storage (specs/mail R2). */
  secrets: SecretPort
  /** The host's real `FsPort` — attachments, import sources, `.eml` writes. */
  fs: FsPort
  /** Injectable time (confirmations expire, jobs tick). */
  clock: Clock
  /** The host logger. */
  logger: Logger
  /** The workspace root of the call's session; `''` = none (specs/mcp R32a). */
  resolveWorkspaceRoot(sessionId: string | null): Promise<string>
}

/** The engine root a path argument lives under, plus the path under that root. */
export interface RootedPath {
  root: string
  path: string
}

/**
 * Addresses one path argument (specs/excel R1 修订, reused for mail): an
 * absolute path addresses the root of its own filesystem; a relative path
 * resolves against the call's session workspace. An empty workspace root
 * throws `WORKSPACE_UNAVAILABLE` — a relative path needs a workspace.
 */
export async function rootFor(
  ctx: EmailServiceContext,
  sessionId: string | null,
  path: string,
): Promise<RootedPath> {
  const address = addressPath(path)
  if (address.absolute) {
    return { root: address.root, path: address.path }
  }
  const workspaceRoot = await ctx.resolveWorkspaceRoot(sessionId)
  if (workspaceRoot === '') {
    throw new EmailError('WORKSPACE_UNAVAILABLE', 'the session has no workspace to resolve the path in')
  }
  return { root: workspaceRoot, path }
}
