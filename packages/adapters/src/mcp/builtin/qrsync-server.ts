/**
 * The built-in `qrsync` MCP server (specs/qrsync S-27/R31): the offline
 * QR-transfer engine behind nine tools plus the App HTML as a single
 * `ui://qrsync/app` resource. Same hosting shape as the excel server (S-07
 * R31/R32): every `attach` builds a fresh low-level SDK `Server` for the
 * fresh end of an in-memory pair. The send/save session stores and the
 * history live across reconnects — they are created once, here, and closed
 * over — while the tool-call handling itself lives in `qrsync-handlers.ts`
 * and `qrsync-save.ts`.
 */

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
import type { Clock, FsPort, StorePort } from '@infinia/v2-protocol'

import { BUILTIN_SESSION_META_KEY } from '../builtin.js'
import type { BuiltinServerDefinition } from '../types.js'
import { QrsyncHistory } from './qrsync-history.js'
import { runTool } from './qrsync-handlers.js'
import type { QrsyncRuntime } from './qrsync-handlers.js'
import { SaveSessions, SendSessions, randomSessionId } from './qrsync-sessions.js'
import {
  QRSYNC_APP_MIME,
  QRSYNC_RESOURCE_URI,
  QRSYNC_SERVER_ID,
  TOOL_DEFINITIONS,
  type QrsyncToolDefinition,
  type QrsyncToolName,
} from './qrsync-tools.js'

export { QRSYNC_RESOURCE_URI, QRSYNC_SERVER_ID }

/** Options of the built-in qrsync server (specs/qrsync S-27). */
export interface QrsyncBuiltinOptions {
  /** The real FsPort — not session-pruned. */
  fs: FsPort
  /** The host's key-value store behind the transfer history (R10). */
  store: StorePort
  /** All session TTLs and history timestamps come from here. */
  clock: Clock
  /**
   * R32a: the workspace root of the call's session — the owning project's
   * directory, else the host-level binding; `''` = none. `null` = the call
   * carries no session.
   */
  resolveWorkspaceRoot: (sessionId: string | null) => Promise<string>
  /** The built App HTML. */
  uiHtml: string
  appVersion: string
  /** Test seam: the history id source. */
  newHistoryId?: () => string
}

/** MCP's resource-not-found application error code (server-defined range). */
const RESOURCE_NOT_FOUND = -32002

const TOOL_NAME_SET: ReadonlySet<string> = new Set(TOOL_DEFINITIONS.map((definition) => definition.name))

function isQrsyncToolName(name: string): name is QrsyncToolName {
  return TOOL_NAME_SET.has(name)
}

/** The SDK tool entry: the definition plus the `_meta` App binding. */
function sdkToolOf(definition: QrsyncToolDefinition): Tool {
  return {
    name: definition.name,
    description: definition.description,
    inputSchema: definition.inputSchema,
    annotations: definition.annotations,
    _meta: definition.meta,
  }
}

/** One fresh low-level server instance: nine tools plus the App resource. */
function buildServer(options: QrsyncBuiltinOptions, runtime: QrsyncRuntime): Server {
  const server = new Server(
    { name: 'infinia-qrsync', version: options.appVersion },
    {
      capabilities: { tools: {}, resources: {} },
      instructions:
        'Offline QR-code transfers between air-gapped machines. Call prepare with a path or text to open a send ' +
        'session the App plays as QR frames; history_list shows completed transfers. Relative paths resolve ' +
        'against the workspace, absolute paths are taken as-is.',
    },
  )
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOL_DEFINITIONS.map(sdkToolOf),
  }))
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const name = request.params.name
    if (!isQrsyncToolName(name)) {
      throw new McpError(ErrorCode.InvalidParams, `unknown tool: ${name}`)
    }
    // R32a: the call's session rides the `_meta` extension key written by the
    // builtin connection; absent or non-string means "no session".
    const meta = request.params._meta
    const rawSession = meta?.[BUILTIN_SESSION_META_KEY]
    const sessionId = typeof rawSession === 'string' ? rawSession : null
    return await runTool(name, request.params.arguments ?? {}, runtime, extra.signal, sessionId)
  })
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [{ uri: QRSYNC_RESOURCE_URI, name: 'Offline Transfer', mimeType: QRSYNC_APP_MIME }],
  }))
  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    if (request.params.uri !== QRSYNC_RESOURCE_URI) {
      throw new McpError(RESOURCE_NOT_FOUND, `Resource not found: ${request.params.uri}`)
    }
    // No `_meta`: the App resource declares no csp and no permissions (R26).
    return { contents: [{ uri: QRSYNC_RESOURCE_URI, mimeType: QRSYNC_APP_MIME, text: options.uiHtml }] }
  })
  return server
}

/**
 * The `qrsync` built-in server definition (S-07 R31): `attach` builds a fresh
 * server instance per call so every (re)connect serves its own in-memory
 * pair, while the session stores persist across reconnects.
 */
export function createQrsyncBuiltinDefinition(options: QrsyncBuiltinOptions): BuiltinServerDefinition {
  const runtime: QrsyncRuntime = {
    fs: options.fs,
    resolveWorkspaceRoot: options.resolveWorkspaceRoot,
    sends: new SendSessions(options.clock),
    saves: new SaveSessions(options.clock),
    history: new QrsyncHistory(options.store, options.newHistoryId ?? defaultHistoryId, () => options.clock.now()),
  }
  return {
    id: QRSYNC_SERVER_ID,
    name: 'Offline Transfer',
    attach: async (transport: Transport) => {
      await buildServer(options, runtime).connect(transport)
    },
  }
}

/** The default history id: `h` + 12 lowercase hex. */
function defaultHistoryId(): string {
  return `h${randomSessionId('').slice(0, 12)}`
}
