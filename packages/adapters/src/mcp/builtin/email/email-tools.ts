import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

import { EmailError, type EmailErrorCode } from './email-errors.js'
import type { EmailServiceContext } from './email-context.js'

/**
 * Shared tool-definition plumbing of the built-in `email` server (specs/mail
 * 接口, S-28): the definition shape every domain-card module fills in, the
 * strict argument parse, the success/error answer shapes (the same
 * text-block JSON the excel server produces) and the `FsPort` error mapping.
 * Split out of `email-server.ts` for the file-size rule and so the domain
 * cards' modules import only this file.
 */

/** Connection id of the built-in email server (S-07 R31, specs/mail 接口). */
export const EMAIL_SERVER_ID = 'email'

/** App resource URI of the Email Center UI (specs/mail 接口). */
export const EMAIL_RESOURCE_URI = 'ui://email/app'

/** MIME type of the App HTML (specs/mcp R26). */
export const EMAIL_APP_MIME = 'text/html;profile=mcp-app'

/** Tool annotations the spec's 工具面与权限 table lists (R31). */
export interface EmailToolAnnotations {
  readonly readOnlyHint?: boolean
  readonly destructiveHint?: boolean
  readonly timeoutHint?: number
}

/**
 * An entity id as a caller spells it: a positive integer, or the same number
 * as a decimal string (the App keeps ids as strings). Parsed to a number, so
 * every module compares plain numbers.
 */
export const ID = z.union([z.number().int().positive(), z.string().regex(/^\d{1,15}$/).transform(Number)])
export const ID_LIST = z.array(ID)

/** The hand-written JSON Schema of a tool's arguments (specs/excel shape). */
export interface EmailToolInputSchema {
  readonly type: 'object'
  readonly properties: Record<string, object>
  readonly additionalProperties: false
  readonly required?: string[]
  /** The SDK's tool schema carries a catch-all index signature. */
  readonly [key: string]: unknown
}

/**
 * One tool of the email server: the listed surface (`name`, `description`,
 * `annotations`, `inputSchema`, the `_meta` App binding) plus the strict
 * envelope the arguments parse through before the handler runs. `meta`
 * carries the App binding in the preferred and the legacy flat key, with
 * `visibility: ['app']` for the app-only tools (R30).
 */
export interface EmailToolDefinition<Args extends Record<string, unknown> = Record<string, unknown>> {
  readonly name: string
  readonly description: string
  readonly annotations: EmailToolAnnotations
  readonly inputSchema: EmailToolInputSchema
  readonly arguments: z.ZodType<Args>
  readonly meta: Record<string, unknown>
}

/** One domain-card module: its tools plus their single dispatcher. */
export interface EmailToolModule {
  readonly tools: readonly EmailToolDefinition[]
  handle(
    name: string,
    args: Record<string, unknown>,
    ctx: EmailServiceContext,
    sessionId: string | null,
    signal: AbortSignal,
  ): Promise<unknown>
}

/** The App binding in the preferred `_meta.ui` shape plus the legacy flat key. */
export function uiMeta(visibility?: readonly ['app']): Record<string, unknown> {
  const ui: Record<string, unknown> = { resourceUri: EMAIL_RESOURCE_URI }
  if (visibility !== undefined) ui['visibility'] = visibility
  return { ui, 'ui/resourceUri': EMAIL_RESOURCE_URI }
}

/** First problem path of a failed argument parse: dotted, key-named (E4). */
function problemPath(issue: z.core.$ZodIssue | undefined): string {
  if (issue === undefined) return ''
  if (issue.path.length > 0) return issue.path.map((segment) => String(segment)).join('.')
  if (issue.code === 'unrecognized_keys' && issue.keys.length > 0) {
    const first = issue.keys[0]
    return first === undefined ? '' : String(first)
  }
  return ''
}

/**
 * The strict argument envelope (specs/mail 接口): unknown keys or wrong
 * types throw `INVALID_ARGUMENTS` with `details.path` naming the first
 * offending field.
 */
export function parseArguments<Args extends Record<string, unknown>>(
  definition: EmailToolDefinition<Args>,
  rawArguments: Record<string, unknown>,
): Args {
  const parsed = definition.arguments.safeParse(rawArguments)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const path = problemPath(issue)
    const message = issue === undefined ? 'invalid arguments' : issue.message
    throw new EmailError(
      'INVALID_ARGUMENTS',
      `invalid arguments for '${definition.name}': ${message}`,
      path === '' ? undefined : { path },
    )
  }
  return parsed.data
}

function textBlock(text: string): { type: 'text'; text: string } {
  return { type: 'text', text }
}

/** The success answer: the structured result as one JSON text block. */
export function ok(result: Record<string, unknown>): CallToolResult {
  return {
    content: [textBlock(JSON.stringify(result))],
    structuredContent: result,
  }
}

/** The error's own message without the `CODE: ` prefix a port error bakes in. */
function bareMessageOf(error: unknown, code: string): string {
  const message = error instanceof Error ? error.message : String(error)
  if (message.startsWith(`${code}: `)) return message.slice(code.length + 2)
  return message
}

/**
 * The spec's error answer (specs/mail 接口): `<CODE>: <English message>` as
 * one text block plus the structured `{ error: { code, message, details? } }`
 * — the same shape the excel server answers. An `EmailError` answers with its
 * own code; anything else with `INTERNAL_ERROR`.
 */
export function emailErrorResult(error: unknown): CallToolResult {
  const code: EmailErrorCode = error instanceof EmailError ? error.code : 'INTERNAL_ERROR'
  const message = bareMessageOf(error, code)
  const details = error instanceof EmailError && error.details !== undefined ? error.details : undefined
  return {
    isError: true,
    content: [textBlock(`${code}: ${message}`)],
    structuredContent: {
      error: {
        code,
        message,
        ...(details === undefined ? {} : { details }),
      },
    },
  }
}

/**
 * Maps a thrown `FsPort` rejection onto the email error surface: `NOT_FOUND`
 * becomes `FILE_NOT_FOUND`, `PATH_OUTSIDE_ROOT`/`PATH_CYCLE` collapse to
 * `PATH_OUTSIDE_ROOT`; the port's message passes through. Anything else is
 * returned untouched so the caller's own mapping decides.
 */
export function mapPortError(error: unknown): EmailError | null {
  const code =
    typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : ''
  const message = error instanceof Error ? error.message : String(error)
  if (code === 'NOT_FOUND') return new EmailError('FILE_NOT_FOUND', message)
  if (code === 'PATH_OUTSIDE_ROOT') return new EmailError('PATH_OUTSIDE_ROOT', message)
  if (code === 'PATH_CYCLE') return new EmailError('PATH_OUTSIDE_ROOT', message)
  return null
}
