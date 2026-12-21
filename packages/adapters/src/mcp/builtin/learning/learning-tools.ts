import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

import { redact } from '@infinia/v2-agent'
import { LearningError } from '@infinia/v2-protocol'

/**
 * Shared tool plumbing of the built-in `learning` server (specs/happylearning
 * 接口, S-29): the connection/resource constants, the eight tool definitions
 * (the three reads model-visible with `readOnlyHint`, the four config/PASSKEY
 * tools app-only — the model must never handle the PASSKEY, R7), the strict
 * argument envelope and the answer shapes: one flat JSON text block plus
 * `structuredContent`, every string through the token `redact` (R7), and
 * errors as `<CODE>: <English message>` with the structured
 * `{ error: { code, message } }` — the same convention the email server
 * answers with.
 */

/** Connection id of the built-in learning server (S-07 R31, specs/happylearning 接口). */
export const LEARNING_SERVER_ID = 'learning'

/** App resource URI of the Learning Progress UI (specs/happylearning 接口). */
export const LEARNING_RESOURCE_URI = 'ui://learning/app'

/** MIME type of the App HTML (specs/mcp R26). */
export const LEARNING_APP_MIME = 'text/html;profile=mcp-app'

/** Tool annotations of the learning server (R31: `read` tools carry `readOnlyHint`). */
export interface LearningToolAnnotations {
  readonly readOnlyHint?: boolean
  readonly timeoutHint?: number
}

/** The hand-written JSON Schema of a tool's arguments (specs/excel shape). */
export interface LearningToolInputSchema {
  readonly type: 'object'
  readonly properties: Record<string, object>
  readonly additionalProperties: false
  readonly required?: string[]
  /** The SDK's tool schema carries a catch-all index signature. */
  readonly [key: string]: unknown
}

/**
 * One tool of the learning server: the listed surface (`name`, `description`,
 * `annotations`, `inputSchema`, the `_meta` App binding) plus the strict
 * envelope the arguments parse through before the handler runs.
 */
export interface LearningToolDefinition<Args extends Record<string, unknown> = Record<string, unknown>> {
  readonly name: string
  readonly description: string
  readonly annotations: LearningToolAnnotations
  readonly inputSchema: LearningToolInputSchema
  readonly arguments: z.ZodType<Args>
  readonly meta: Record<string, unknown>
}

/** Shell-only codes: argument misuse and unexpected throws (domain codes ride `LearningError`). */
export type LearningShellErrorCode = 'INVALID_ARGUMENTS' | 'INTERNAL_ERROR'

/** Coded failure of the server shell itself (argument envelope, unexpected throws). */
export class LearningToolError extends Error {
  readonly code: LearningShellErrorCode
  readonly details?: Record<string, unknown>

  constructor(code: LearningShellErrorCode, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'LearningToolError'
    this.code = code
    if (details !== undefined) this.details = details
  }
}

/** The App binding in the preferred `_meta.ui` shape plus the legacy flat key. */
export function uiMeta(visibility?: readonly ['app']): Record<string, unknown> {
  const ui: Record<string, unknown> = { resourceUri: LEARNING_RESOURCE_URI }
  if (visibility !== undefined) ui['visibility'] = visibility
  return { ui, 'ui/resourceUri': LEARNING_RESOURCE_URI }
}

/** One tool spec: effect, visibility flag, hand-written schema and the strict zod envelope. */
interface LearningToolSpec<Args extends Record<string, unknown>> {
  readonly name: string
  readonly description: string
  /** R31: `read` tools carry `readOnlyHint`; every other tool is `write` (local store only). */
  readonly readOnly?: boolean
  /** R30: app-only tools answer `visibility: ['app']` in the `_meta.ui`. */
  readonly appOnly?: boolean
  readonly inputSchema: LearningToolInputSchema
  readonly arguments: z.ZodType<Args>
}

function defineLearningTool<Args extends Record<string, unknown>>(spec: LearningToolSpec<Args>): LearningToolDefinition<Args> {
  const annotations: LearningToolAnnotations = spec.readOnly === true ? { readOnlyHint: true } : {}
  return {
    name: spec.name,
    description: spec.description,
    annotations,
    inputSchema: spec.inputSchema,
    arguments: spec.arguments,
    meta: uiMeta(spec.appOnly === true ? ['app'] : undefined),
  }
}

// --- the eight tools (specs/happylearning 接口 table) -------------------------

export const configSave = defineLearningTool({
  name: 'learning_config_save',
  description:
    'Validate and store the learning platform configuration (the JSON text exported from the original project). ' +
    'The configuration carries no secrets.',
  appOnly: true,
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['configJson'],
    properties: { configJson: { type: 'string', description: 'The configuration JSON text' } },
  },
  arguments: z.strictObject({ configJson: z.string().min(1) }),
})

export const configGet = defineLearningTool({
  name: 'learning_config_get',
  description:
    'Report whether the learning platform is configured: the platform base URL and whether a PASSKEY is stored. ' +
    'Never includes the configuration text or any secret.',
  readOnly: true,
  inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  arguments: z.strictObject({}),
})

export const configClear = defineLearningTool({
  name: 'learning_config_clear',
  description: 'Clear the stored learning configuration and, with it, the stored PASSKEY.',
  appOnly: true,
  inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  arguments: z.strictObject({}),
})

export const passkeySet = defineLearningTool({
  name: 'learning_passkey_set',
  description:
    'Validate and seal the learning platform PASSKEY (the browser cookie string carrying the m0biletoken value). ' +
    'Stored sealed on this machine only; never returned by any tool.',
  appOnly: true,
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['passkey'],
    properties: { passkey: { type: 'string', description: 'The cookie string copied from the browser' } },
  },
  arguments: z.strictObject({ passkey: z.string().min(1) }),
})

export const passkeyClear = defineLearningTool({
  name: 'learning_passkey_clear',
  description: 'Forget the stored learning PASSKEY.',
  appOnly: true,
  inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  arguments: z.strictObject({}),
})

export const progress = defineLearningTool({
  name: 'learning_progress',
  description:
    'Fetch the study-hour progress from the enterprise learning platform: major and elective hours against the ' +
    'required hours, with the platform pass/fail word for each. Read-only.',
  readOnly: true,
  inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  arguments: z.strictObject({}),
})

export const lessons = defineLearningTool({
  name: 'learning_lessons',
  description:
    'List the courses of one kind from the enterprise learning platform, 16 per page. ' +
    'kind selects major or elective; page starts at 1. Read-only.',
  readOnly: true,
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['kind'],
    properties: {
      kind: { type: 'string', enum: ['major', 'elective'] },
      page: { type: 'integer', minimum: 1, description: 'Defaults to 1' },
    },
  },
  arguments: z.strictObject({
    kind: z.enum(['major', 'elective']),
    page: z.coerce.number().int().min(1).optional().default(1),
  }),
})

export const lesson = defineLearningTool({
  name: 'learning_lesson',
  description:
    "Fetch one course's detail from the enterprise learning platform: hours, progress, and per-courseware " +
    'duration, learned seconds and progress. businessType 1 is elective, 64 is major. Read-only.',
  readOnly: true,
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['lessonId'],
    properties: {
      lessonId: { type: 'integer', minimum: 1 },
      businessType: { type: 'integer', enum: [1, 64], description: 'Defaults to 1 (elective)' },
      businessId: { type: 'integer', minimum: 1, description: 'Defaults to the lessonId' },
    },
  },
  arguments: z.strictObject({
    lessonId: z.number().int().positive(),
    businessType: z.union([z.literal(1), z.literal(64)]).optional().default(1),
    businessId: z.number().int().positive().optional(),
  }),
})

/** The listed surface of the built-in learning server, in the 接口 table's order. */
export const LEARNING_TOOLS: readonly LearningToolDefinition[] = [
  configSave,
  configGet,
  configClear,
  passkeySet,
  passkeyClear,
  progress,
  lessons,
  lesson,
]

// --- answers -----------------------------------------------------------------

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
 * The strict argument envelope (specs/happylearning 接口): unknown keys or
 * wrong types throw `INVALID_ARGUMENTS` with `details.path` naming the first
 * offending field.
 */
export function parseArguments<Args extends Record<string, unknown>>(
  definition: LearningToolDefinition<Args>,
  rawArguments: Record<string, unknown>,
): Args {
  const parsed = definition.arguments.safeParse(rawArguments)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const path = problemPath(issue)
    const message = issue === undefined ? 'invalid arguments' : issue.message
    throw new LearningToolError(
      'INVALID_ARGUMENTS',
      `invalid arguments for '${definition.name}': ${message}`,
      path === '' ? undefined : { path },
    )
  }
  return parsed.data
}

/** Redacts every string inside a tool result (specs/happylearning R7). */
function redactValue(value: unknown): unknown {
  if (typeof value === 'string') return redact(value)
  if (Array.isArray(value)) return value.map(redactValue)
  if (typeof value === 'object' && value !== null) {
    const record: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) record[key] = redactValue(entry)
    return record
  }
  return value
}

function textBlock(text: string): { type: 'text'; text: string } {
  return { type: 'text', text }
}

/** The success answer: the redacted result as one flat JSON text block. */
export function ok(result: Record<string, unknown>): CallToolResult {
  const redacted = redactValue(result) as Record<string, unknown>
  return {
    content: [textBlock(JSON.stringify(redacted))],
    structuredContent: redacted,
  }
}

/** The message of a thrown error, through `Error` and non-`Error` throws alike. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * The spec's error answer (specs/happylearning 接口, R16): `<CODE>: <English
 * message>` as one text block plus the structured `{ error: { code, message } }`
 * — the same shape the email server answers. A `LearningError` answers with
 * its own code, a caller misuse (the argument envelope's
 * `LearningToolError`, or the engine's `RangeError`) with
 * `INVALID_ARGUMENTS`, anything else with `INTERNAL_ERROR`; every message
 * passes through `redact` (R7).
 */
export function learningErrorResult(error: unknown): CallToolResult {
  let code: string
  let message: string
  let details: Record<string, unknown> | undefined
  if (error instanceof LearningError) {
    code = error.code
    message = error.message
  } else if (error instanceof LearningToolError) {
    code = error.code
    message = error.message
    details = error.details
  } else if (error instanceof RangeError) {
    code = 'INVALID_ARGUMENTS'
    message = messageOf(error)
  } else {
    code = 'INTERNAL_ERROR'
    message = messageOf(error)
  }
  message = redact(message)
  return {
    isError: true,
    content: [textBlock(`${code}: ${message}`)],
    structuredContent: {
      error: { code, message, ...(details === undefined ? {} : { details }) },
    },
  }
}

/** The SDK tool entry: the definition plus the `_meta` App binding. */
export function sdkToolOf(definition: LearningToolDefinition): Tool {
  return {
    name: definition.name,
    description: definition.description,
    inputSchema: definition.inputSchema,
    annotations: definition.annotations,
    _meta: definition.meta,
  }
}

/**
 * The `learning` builtin's `reachesOutside` declaration (specs/excel R37
 * shape): whether THIS call's path arguments leave the workspace. No learning
 * tool takes a path, so never — the declaration is about files, not about
 * the network; declaring the platform reads "outside" would turn every
 * refresh of the App into an approval prompt.
 */
export function learningReachesOutside(tool: string, args: unknown): boolean {
  void tool
  void args
  return false
}
