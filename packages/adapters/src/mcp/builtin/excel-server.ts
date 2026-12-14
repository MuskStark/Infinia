/**
 * The built-in `excel` MCP server (specs/excel/SPEC.md 服务器/错误码/App 资源,
 * card R6.3b): the Excel engine of `@infinia/v2-agent` behind four tools plus
 * the wizard HTML as a single App resource. Card R6.3's generic built-in table
 * hosts it in-process (S-07 R31/R32): every `attach` builds a fresh low-level
 * SDK `Server` for the fresh end of an in-memory pair, so projection,
 * capability mapping and fail-closed behaviour are identical to external
 * servers. All paths only ever touch the injected `FsPort`: relative ones
 * under the workspace resolved per call from the call's session (S-07 R32a,
 * card R7.2), absolute ones under the root of their own filesystem (specs/excel
 * R1 修订, card R9.9); sampling/elicitation are never registered (R32). The
 * tool-call handling itself lives in `excel-handlers.ts`.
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
import type { FsPort } from '@infinia/v2-protocol'

import { BUILTIN_SESSION_META_KEY } from '../builtin.js'
import type { BuiltinServerDefinition } from '../types.js'
import {
  EXCEL_APP_MIME,
  EXCEL_RESOURCE_URI,
  EXCEL_SERVER_ID,
  TOOL_DEFINITIONS,
  type ExcelToolDefinition,
  type ExcelToolName,
} from './excel-tools.js'
import { runTool } from './excel-handlers.js'

export { EXCEL_RESOURCE_URI, EXCEL_SERVER_ID } from './excel-tools.js'

/** Options of the built-in excel server (card R6.3b). */
export interface ExcelBuiltinOptions {
  /** The real FsPort — not session-pruned (R6.3b). */
  fs: FsPort
  /**
   * R32a: the workspace root of the call's session — the owning project's
   * directory, else the host-level binding; `''` = none. `null` = the call
   * carries no session.
   */
  resolveWorkspaceRoot: (sessionId: string | null) => Promise<string>
  /** The built wizard HTML (card R6.6's dist/index.html). */
  uiHtml: string
  appVersion: string
}

/** MCP's resource-not-found application error code (server-defined range). */
const RESOURCE_NOT_FOUND = -32002

function isExcelToolName(name: string): name is ExcelToolName {
  return name === 'analyze' || name === 'estimate' || name === 'split' || name === 'browse'
}

/** The SDK tool entry: the definition plus the `_meta` App binding. */
function sdkToolOf(definition: ExcelToolDefinition): Tool {
  return {
    name: definition.name,
    description: definition.description,
    inputSchema: definition.inputSchema,
    annotations: definition.annotations,
    _meta: definition.meta,
  }
}

/** One fresh low-level server instance: four tools plus the App resource. */
function buildServer(options: ExcelBuiltinOptions): Server {
  const server = new Server(
    { name: 'infinia-excel', version: options.appVersion },
    {
      capabilities: { tools: {}, resources: {} },
      instructions:
        'Split .xlsx workbooks by sheet, by the values of a column, or by rules. Call analyze first ' +
        'to learn sheet names and header columns. Paths are relative to the workspace or absolute.',
    },
  )
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOL_DEFINITIONS.map(sdkToolOf),
  }))
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const name = request.params.name
    if (!isExcelToolName(name)) {
      throw new McpError(ErrorCode.InvalidParams, `unknown tool: ${name}`)
    }
    // R32a: the call's session rides the `_meta` extension key written by the
    // builtin connection; absent or non-string means "no session".
    const meta = request.params._meta
    const rawSession = meta?.[BUILTIN_SESSION_META_KEY]
    const sessionId = typeof rawSession === 'string' ? rawSession : null
    return await runTool(name, request.params.arguments ?? {}, options, extra.signal, sessionId)
  })
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [{ uri: EXCEL_RESOURCE_URI, name: 'Excel Splitter', mimeType: EXCEL_APP_MIME }],
  }))
  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    if (request.params.uri !== EXCEL_RESOURCE_URI) {
      throw new McpError(RESOURCE_NOT_FOUND, `Resource not found: ${request.params.uri}`)
    }
    // No `_meta`: the App resource declares no csp and no permissions (R26).
    return { contents: [{ uri: EXCEL_RESOURCE_URI, mimeType: EXCEL_APP_MIME, text: options.uiHtml }] }
  })
  return server
}

/**
 * The `excel` built-in server definition (S-07 R31): `attach` builds a fresh
 * server instance per call so every (re)connect serves its own in-memory pair.
 */
export function createExcelBuiltinDefinition(options: ExcelBuiltinOptions): BuiltinServerDefinition {
  return {
    id: EXCEL_SERVER_ID,
    name: 'Excel Splitter',
    attach: async (transport: Transport) => {
      await buildServer(options).connect(transport)
    },
  }
}
