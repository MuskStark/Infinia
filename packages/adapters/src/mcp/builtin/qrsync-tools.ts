/**
 * Tool definitions of the built-in `qrsync` server (specs/qrsync 接口 table,
 * R8/R9): the strict argument envelopes answered before the engine, the
 * hand-written JSON Schema `inputSchema`s, the annotations behind the
 * capability mapping (`readOnlyHint` → read, else execute) and the `_meta.ui`
 * App binding in both the preferred and the legacy flat key. App-only tools
 * (R8) carry `visibility: ["app"]`; the model-and-UI ones keep the default.
 */

import { z } from 'zod'

/** Connection id of the built-in qrsync server (specs/qrsync S-27). */
export const QRSYNC_SERVER_ID = 'qrsync'

/** App resource URI of the transfer UI (specs/qrsync 接口). */
export const QRSYNC_RESOURCE_URI = 'ui://qrsync/app'

/** MIME type of the App HTML (specs/qrsync 接口). */
export const QRSYNC_APP_MIME = 'text/html;profile=mcp-app'

/** The error surface of the qrsync domain (specs/qrsync 接口 错误码 column). */
export type QrsyncErrorCode =
  | 'INVALID_ARGUMENTS'
  | 'WORKSPACE_UNAVAILABLE'
  | 'FILE_NOT_FOUND'
  | 'FILE_TOO_LARGE'
  | 'PATH_OUTSIDE_ROOT'
  | 'PAYLOAD_TOO_LARGE'
  | 'SESSION_NOT_FOUND'
  | 'SAVE_CAPACITY'
  | 'SIZE_EXCEEDED'
  | 'SHA256_MISMATCH'
  | 'WRITE_FAILED'
  | 'HISTORY_NOT_FOUND'

/** Error with a stable machine-readable code for the qrsync domain. */
export class QrsyncError extends Error {
  readonly code: QrsyncErrorCode
  readonly details?: Record<string, unknown>

  constructor(code: QrsyncErrorCode, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'QrsyncError'
    this.code = code
    if (details !== undefined) this.details = details
  }
}

export type QrsyncToolName =
  | 'prepare'
  | 'frames'
  | 'end'
  | 'save_open'
  | 'save_append'
  | 'save_commit'
  | 'save_abort'
  | 'history_list'
  | 'history_delete'

/** Argument envelopes, validated before anything reaches the engine. */
export const PREPARE_ARGUMENTS = z.strictObject({
  path: z.string().optional(),
  text: z.string().optional(),
  fileName: z.string().optional(),
  chunkSize: z.number().optional(),
  ecc: z.enum(['L', 'M', 'Q', 'H']).optional(),
})
export const FRAMES_ARGUMENTS = z.strictObject({
  transferId: z.string(),
  from: z.number().int().min(0),
  count: z.number().int().min(1),
})
export const END_ARGUMENTS = z.strictObject({ transferId: z.string(), played: z.boolean().optional() })
export const SAVE_OPEN_ARGUMENTS = z.strictObject({
  fileName: z.string(),
  size: z.number().int().min(0),
  sha256: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/)
    .optional(),
})
export const SAVE_APPEND_ARGUMENTS = z.strictObject({ saveId: z.string(), dataBase64: z.string() })
export const SAVE_COMMIT_ARGUMENTS = z.strictObject({
  saveId: z.string(),
  directory: z.string(),
  /** Extra fields recorded with the history row (R6/R10). */
  source: z.enum(['screen', 'images']).optional(),
  durationMs: z.number().int().min(0).optional(),
})
export const SAVE_ABORT_ARGUMENTS = z.strictObject({ saveId: z.string() })
export const HISTORY_LIST_ARGUMENTS = z.strictObject({
  limit: z.number().int().min(1).optional(),
  offset: z.number().int().min(0).optional(),
})
export const HISTORY_DELETE_ARGUMENTS = z.strictObject({ id: z.string() })

interface QrsyncToolAnnotations {
  readonly readOnlyHint?: boolean
  readonly destructiveHint?: boolean
}

export interface QrsyncToolInputSchema {
  readonly type: 'object'
  readonly properties: Record<string, object>
  readonly additionalProperties: false
  readonly required?: string[]
  /** The SDK's tool schema carries a catch-all index signature. */
  readonly [key: string]: unknown
}

export interface QrsyncToolDefinition {
  readonly name: QrsyncToolName
  readonly description: string
  readonly annotations: QrsyncToolAnnotations
  readonly inputSchema: QrsyncToolInputSchema
  /** `_meta` of the listed tool: the App binding plus the legacy flat key. */
  readonly meta: Record<string, unknown>
}

/** The App binding in the preferred `_meta.ui` shape plus the legacy flat key. */
function uiMeta(visibility?: readonly ['app']): Record<string, unknown> {
  const ui: Record<string, unknown> = { resourceUri: QRSYNC_RESOURCE_URI }
  if (visibility !== undefined) ui['visibility'] = visibility
  return { ui, 'ui/resourceUri': QRSYNC_RESOURCE_URI }
}

const ERROR_CODES =
  'Error codes: INVALID_ARGUMENTS (unknown or mistyped arguments; details.path names the first offending field), ' +
  'WORKSPACE_UNAVAILABLE (a relative path with no workspace for this call), ' +
  'FILE_NOT_FOUND, PATH_OUTSIDE_ROOT (an escaping path), FILE_TOO_LARGE (a source file over 64 MiB), ' +
  'PAYLOAD_TOO_LARGE (text over 64 MiB), SESSION_NOT_FOUND (unknown or expired transferId/saveId), ' +
  'SAVE_CAPACITY (the save-store is full), SIZE_EXCEEDED (an append over the declared size or the 512 KiB per-call cap), ' +
  'SHA256_MISMATCH (the committed bytes do not match the declared digest; nothing is written), ' +
  'WRITE_FAILED (the host filesystem rejected the write), HISTORY_NOT_FOUND (no history row with that id).'

/** The nine tools, in registration order (specs/qrsync 接口 table). */
export const TOOL_DEFINITIONS: readonly QrsyncToolDefinition[] = [
  {
    name: 'prepare',
    description:
      'Prepare an offline QR-code transfer (air-gapped file/text delivery): compresses, chunks and hashes the ' +
      'payload and opens a send session whose frames the App plays as QR codes. Give exactly one source: ' +
      '"path" (a project-relative or absolute file path) or "text" plus an optional "fileName" (default note.txt). ' +
      '"chunkSize" defaults to 600 and is clamped to [300, 2300], then capped by "ecc" (L 2300 / M 1800 / Q 1250 / H 950; default M). ' +
      'Returns { transferId, fileName, rawSize, deflateSize, totalChunks, chunkSize, sha256 }. ' +
      ERROR_CODES,
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        path: { type: 'string', description: 'Project-relative file path, or an absolute path anywhere on this computer' },
        text: { type: 'string', description: 'Text to transfer; exactly one of path/text' },
        fileName: { type: 'string', description: 'Receiver-side file name for text sources; default note.txt' },
        chunkSize: { type: 'number', description: 'Bytes per QR payload chunk; default 600, clamped to [300, 2300]' },
        ecc: { enum: ['L', 'M', 'Q', 'H'], description: 'QR error-correction level; default M' },
      },
    },
    meta: uiMeta(),
  },
  {
    name: 'frames',
    description:
      'App-only. Render a page of a send session\'s playback script on demand: returns ' +
      '{ transferId, from, totalChunks, frames } — the frame texts at positions from..from+count-1; position 0 ' +
      `and every 101st carry the metadata frame, positions never run out. ${ERROR_CODES}`,
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        transferId: { type: 'string' },
        from: { type: 'integer', minimum: 0, description: 'Playback position of the first frame; positions are unbounded' },
        count: { type: 'integer', minimum: 1, description: 'Frame count, clamped to at most 500' },
      },
      required: ['transferId', 'from', 'count'],
    },
    meta: uiMeta(['app']),
  },
  {
    name: 'end',
    description:
      'App-only. Release a send session immediately; pass played=true after a full playback round so a SEND ' +
      `history row is recorded. ${ERROR_CODES}`,
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: { transferId: { type: 'string' }, played: { type: 'boolean' } },
      required: ['transferId'],
    },
    meta: uiMeta(['app']),
  },
  {
    name: 'save_open',
    description: `App-only. Open a save session for a received file: { fileName, size, sha256? }. ${ERROR_CODES}`,
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        fileName: { type: 'string' },
        size: { type: 'integer', minimum: 0, description: 'Total byte count the App is about to append' },
        sha256: { type: 'string', description: 'Optional declared SHA-256 (64 hex); commit verifies it' },
      },
      required: ['fileName', 'size'],
    },
    meta: uiMeta(['app']),
  },
  {
    name: 'save_append',
    description:
      `App-only. Append one base64 chunk (at most 512 KiB decoded) to a save session; the running total must ` +
      `stay within the declared size. ${ERROR_CODES}`,
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: { saveId: { type: 'string' }, dataBase64: { type: 'string', description: 'Standard base64 of the chunk' } },
      required: ['saveId', 'dataBase64'],
    },
    meta: uiMeta(['app']),
  },
  {
    name: 'save_commit',
    description:
      'App-only. Write a completed save session to disk: re-verifies the declared SHA-256, never overwrites ' +
      '(a same-named file becomes "<stem> (n)<ext>"), records a RECEIVE history row, and answers ' +
      '{ path, bytes, fileName }. "directory" may be absolute or project-relative; empty string = this ' +
      `session's workspace. "source" and "durationMs" are recorded with the history row. ${ERROR_CODES}`,
    annotations: {},
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        saveId: { type: 'string' },
        directory: { type: 'string', description: 'Target directory, project-relative or absolute; "" = the workspace' },
        source: { enum: ['screen', 'images'], description: 'Recorded with the history row' },
        durationMs: { type: 'integer', minimum: 0, description: 'Recorded with the history row' },
      },
      required: ['saveId', 'directory'],
    },
    meta: uiMeta(['app']),
  },
  {
    name: 'save_abort',
    description: `App-only. Drop a save session without writing anything. ${ERROR_CODES}`,
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: { saveId: { type: 'string' } },
      required: ['saveId'],
    },
    meta: uiMeta(['app']),
  },
  {
    name: 'history_list',
    description:
      `List completed offline transfers, newest first: { items, total }, each item ` +
      `{ id, direction, fileName, size, chunks, sha256, source?, durationMs?, createdAt }. ${ERROR_CODES}`,
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        limit: { type: 'integer', minimum: 1, description: 'Default 50, clamped to [1, 200]' },
        offset: { type: 'integer', minimum: 0 },
      },
    },
    meta: uiMeta(),
  },
  {
    name: 'history_delete',
    description: `Delete one history row permanently. ${ERROR_CODES}`,
    annotations: { destructiveHint: true },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: { id: { type: 'string' } },
      required: ['id'],
    },
    meta: uiMeta(),
  },
]
