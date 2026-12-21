/**
 * Shared answer plumbing of the built-in `qrsync` server's tools: the strict
 * argument envelopes' parse failures (`INVALID_ARGUMENTS` with
 * `details.path`), the error answer shape identical to excel's (`isError:
 * true` + one text block of JSON `{code, message, details?}`), the success
 * shape, and the workspace/addressing resolution shared with specs/excel
 * R32a/R37 (absolute paths bring the root of their own filesystem).
 */

import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { AddressedPath } from '@infinia/v2-agent'
import { addressPath } from '@infinia/v2-agent'
import { z } from 'zod'

import { messageOf } from '../types.js'
import { QrsyncError, type QrsyncErrorCode, type QrsyncToolName } from './qrsync-tools.js'
import type { QrsyncRuntime } from './qrsync-handlers.js'

function textBlock(text: string): { type: 'text'; text: string } {
  return { type: 'text', text }
}

/** First problem path of a failed argument parse: dotted, key-named. */
function problemPath(issue: z.core.$ZodIssue | undefined): string {
  if (issue === undefined) return ''
  if (issue.path.length > 0) return issue.path.map((segment) => String(segment)).join('.')
  if (issue.code === 'unrecognized_keys' && issue.keys.length > 0) {
    const first = issue.keys[0]
    return first === undefined ? '' : String(first)
  }
  return ''
}

/** Parse one strict envelope; a failure answers INVALID_ARGUMENTS. */
export function parseArguments<T extends Record<string, unknown>>(
  schema: z.ZodType<T>,
  rawArguments: Record<string, unknown>,
  tool: QrsyncToolName,
): T {
  const parsed = schema.safeParse(rawArguments)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const path = problemPath(issue)
    const message = issue === undefined ? 'invalid arguments' : issue.message
    throw new QrsyncError(
      'INVALID_ARGUMENTS',
      `invalid arguments for '${tool}': ${message}`,
      path === '' ? undefined : { path },
    )
  }
  return parsed.data
}

/** Port failures map onto the tool codes; anything else stays INTERNAL_ERROR. */
export function errorCodeOf(error: unknown): string {
  if (error instanceof QrsyncError) return error.code
  const raw =
    typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : ''
  if (raw === 'NOT_FOUND') return 'FILE_NOT_FOUND'
  if (raw === 'PATH_OUTSIDE_ROOT' || raw === 'PATH_CYCLE') return 'PATH_OUTSIDE_ROOT'
  return 'INTERNAL_ERROR'
}

/** The English message on its own (a port error bakes `${code}: ` into its message). */
export function bareMessageOf(error: unknown, code: string): string {
  const message = messageOf(error)
  const thrown =
    typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : ''
  if (thrown !== '' && thrown !== code && message.startsWith(`${thrown}: `)) return message.slice(thrown.length + 2)
  if (message.startsWith(`${code}: `)) return message.slice(code.length + 2)
  return message
}

/** The spec's error answer: `<CODE>: <English message>` + structured error. */
export function errorResult(error: unknown): CallToolResult {
  const code = errorCodeOf(error) as QrsyncErrorCode | 'INTERNAL_ERROR'
  const message = bareMessageOf(error, code)
  const details = error instanceof QrsyncError && error.details !== undefined ? error.details : undefined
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

export function successResult(summary: string, structuredContent: Record<string, unknown>): CallToolResult {
  return {
    content: [textBlock(summary), textBlock(JSON.stringify(structuredContent))],
    structuredContent,
  }
}

/**
 * The engine's message for a missing workspace (R32a, same resolution as
 * excel): an empty-string root means the call has none.
 */
export const WORKSPACE_UNAVAILABLE_MESSAGE = 'the call has no workspace to resolve a relative path against'

/** The root a path argument lives under: absolute brings its own filesystem. */
export async function rootOf(runtime: QrsyncRuntime, sessionId: string | null, path: string): Promise<string> {
  const address = addressPath(path)
  if (address.absolute) return address.root
  const workspaceRoot = await runtime.resolveWorkspaceRoot(sessionId)
  if (workspaceRoot === '') throw new QrsyncError('WORKSPACE_UNAVAILABLE', WORKSPACE_UNAVAILABLE_MESSAGE)
  return workspaceRoot
}

/** Address a path argument (spelling kept for the answers). */
export function addressOf(path: string): AddressedPath {
  return addressPath(path)
}
