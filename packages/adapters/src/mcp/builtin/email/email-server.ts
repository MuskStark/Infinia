import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import {
  CallToolRequestSchema,
  ErrorCode,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ReadResourceRequestSchema,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js'
import type { Clock, FsPort, Logger, MailPort, SecretPort, StorePort } from '@infinia/v2-protocol'

import { BUILTIN_SESSION_META_KEY } from '../../builtin.js'
import type { BuiltinServerDefinition } from '../../types.js'
import { EmailError } from './email-errors.js'
import type { EmailServiceContext } from './email-context.js'
import { MailStore } from './email-store.js'
import {
  EMAIL_APP_MIME,
  EMAIL_RESOURCE_URI,
  emailErrorResult,
  mapPortError,
  ok,
  type EmailToolModule,
} from './email-tools.js'

/**
 * The built-in `email` MCP server shell (S-07 R31, specs/mail 接口, S-28):
 * the domain cards' `EmailToolModule`s behind one hosted server — every
 * `attach` builds a fresh low-level SDK `Server` for the fresh end of an
 * in-memory pair, so projection, capability mapping and fail-closed behaviour
 * are identical to external servers. The shell owns the plumbing only: it
 * lists the modules' tools with their App bindings, dispatches a call into
 * the owning module with the freshly built `EmailServiceContext`, wraps a
 * thrown `EmailError` (or port error) into the spec's error answer, and
 * serves the `ui://email/app` resource. Sampling/elicitation are never
 * registered (R32).
 */

/** Options of the built-in email server (S-28); the context is built inside. */
export interface EmailBuiltinOptions {
  /** The domain cards' modules; each contributes its tools and dispatcher. */
  modules: readonly EmailToolModule[]
  /**
   * Steps run once per `attach` before the server connects (specs/mail R23):
   * e.g. the stale-send sweep. Errors are logged and never fatal.
   */
  bootstrap?: readonly ((ctx: EmailServiceContext) => Promise<void>)[]
  /** The SMTP/IMAP transport (specs/mail S-28). */
  mail: MailPort
  /** Sealed credential storage (specs/mail R2). */
  secrets: SecretPort
  /** The real FsPort for attachments, import sources and `.eml` writes. */
  fs: FsPort
  /** The host key-value store the `MailStore` reads and writes. */
  store: StorePort
  clock: Clock
  logger: Logger
  /** The workspace root of the call's session; `''` = none (specs/mcp R32a). */
  resolveWorkspaceRoot: (sessionId: string | null) => Promise<string>
  /** The built Email Center HTML (packages/mail-app's dist/index.html). */
  uiHtml: string
  appVersion: string
}

/** MCP's resource-not-found application error code (server-defined range). */
const RESOURCE_NOT_FOUND = -32002

/** The SDK tool entry: the definition plus the `_meta` App binding. */
function sdkToolOf(definition: EmailToolModule['tools'][number]): Tool {
  return {
    name: definition.name,
    description: definition.description,
    inputSchema: definition.inputSchema,
    annotations: definition.annotations,
    _meta: definition.meta,
  }
}

/** The module owning a tool, or `undefined` for an unknown name. */
function moduleOf(modules: readonly EmailToolModule[], name: string): EmailToolModule | undefined {
  return modules.find((module) => module.tools.some((tool) => tool.name === name))
}

/** Wraps a thrown error: EmailError as-is, port codes mapped, else internal. */
function wrapped(error: unknown): EmailError {
  if (error instanceof EmailError) return error
  return mapPortError(error) ?? new EmailError('INTERNAL_ERROR', error instanceof Error ? error.message : String(error))
}

/** The fresh service context of one call. */
function contextOf(options: EmailBuiltinOptions): EmailServiceContext {
  return {
    store: new MailStore(options.store),
    mail: options.mail,
    secrets: options.secrets,
    fs: options.fs,
    clock: options.clock,
    logger: options.logger,
    resolveWorkspaceRoot: options.resolveWorkspaceRoot,
  }
}

async function runCall(
  options: EmailBuiltinOptions,
  name: string,
  rawArguments: Record<string, unknown>,
  sessionId: string | null,
  signal: AbortSignal,
): Promise<ReturnType<typeof ok>> {
  const module = moduleOf(options.modules, name)
  if (module === undefined) {
    throw new McpError(ErrorCode.InvalidParams, `unknown tool: ${name}`)
  }
  try {
    const result = await module.handle(name, rawArguments, contextOf(options), sessionId, signal)
    return ok(typeof result === 'object' && result !== null ? (result as Record<string, unknown>) : {})
  } catch (error) {
    return emailErrorResult(wrapped(error))
  }
}

/** One fresh low-level server instance: the modules' tools plus the App resource. */
function buildServer(options: EmailBuiltinOptions): Server {
  const server = new Server(
    { name: 'infinia-email', version: options.appVersion },
    {
      capabilities: { tools: {}, resources: {} },
      instructions:
        'The Email Center: mailbox accounts, contacts and tags, confirmation-first sending, ' +
        'and IMAP archiving. Read tools return metadata only; bodies and credentials are never exposed.',
    },
  )
  const tools: readonly Tool[] = options.modules.flatMap((module) => module.tools.map(sdkToolOf))
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }))
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const name = request.params.name
    // R32a: the call's session rides the `_meta` extension key written by the
    // builtin connection; absent or non-string means "no session".
    const meta = request.params._meta
    const rawSession = meta?.[BUILTIN_SESSION_META_KEY]
    const sessionId = typeof rawSession === 'string' ? rawSession : null
    return await runCall(options, name, request.params.arguments ?? {}, sessionId, extra.signal)
  })
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [{ uri: EMAIL_RESOURCE_URI, name: 'Email Center', mimeType: EMAIL_APP_MIME }],
  }))
  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    if (request.params.uri !== EMAIL_RESOURCE_URI) {
      throw new McpError(RESOURCE_NOT_FOUND, `Resource not found: ${request.params.uri}`)
    }
    // No `_meta`: the App resource declares no csp and no permissions (R26).
    return { contents: [{ uri: EMAIL_RESOURCE_URI, mimeType: EMAIL_APP_MIME, text: options.uiHtml }] }
  })
  return server
}

/**
 * The `email` built-in server definition (S-07 R31): `attach` builds a fresh
 * server instance per call so every (re)connect serves its own in-memory
 * pair. The composition root builds it with the real ports; the domain cards
 * add their modules to the list. Each `attach` first runs the bootstrap
 * steps (specs/mail R23) — awaited, errors logged, never fatal.
 */
export function createEmailBuiltinDefinition(options: EmailBuiltinOptions): BuiltinServerDefinition {
  return {
    id: 'email',
    name: 'Email Center',
    attach: async (transport: Transport) => {
      for (const step of options.bootstrap ?? []) {
        try {
          await step(contextOf(options))
        } catch (error) {
          options.logger.error('email bootstrap step failed', {
            error: error instanceof Error ? error.message : String(error),
          })
        }
      }
      await buildServer(options).connect(transport)
    },
  }
}
