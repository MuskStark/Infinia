import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import {
  CallToolRequestSchema,
  ErrorCode,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'
import type { Clock, LearningPort, Logger, SecretPort, StorePort } from '@infinia/v2-protocol'

import type { BuiltinServerDefinition } from '../../types.js'
import { handleLearningTool, type LearningToolContext } from './learning-handlers.js'
import {
  LEARNING_APP_MIME,
  LEARNING_RESOURCE_URI,
  LEARNING_SERVER_ID,
  LEARNING_TOOLS,
  learningErrorResult,
  ok,
  sdkToolOf,
} from './learning-tools.js'

/**
 * The built-in `learning` MCP server (S-07 R31, specs/happylearning 接口):
 * one hosted low-level SDK `Server` per `attach` — a fresh instance for the
 * fresh end of an in-memory pair, so projection, capability mapping and
 * fail-closed behaviour are identical to external servers. It lists the
 * eight tools (the three reads model-visible, the four config/PASSKEY tools
 * app-only, R7/R22), dispatches a call through the strict argument envelope
 * into the handlers, wraps a thrown `LearningError` into the spec's error
 * answer, and serves the `ui://learning/app` resource. Sampling/elicitation
 * are never registered (R32).
 */

/** Options of the built-in learning server (S-29); the context is built inside. */
export interface LearningBuiltinOptions {
  /** The platform transport (specs/happylearning S-29). */
  learning: LearningPort
  /** Sealed PASSKEY storage (specs/happylearning R7). */
  secrets: SecretPort
  /** The host key-value store the configuration and PASSKEY documents live in. */
  store: StorePort
  clock: Clock
  logger: Logger
  /** The built Learning Progress HTML (packages/learning-app's dist/index.html). */
  uiHtml: string
  appVersion: string
}

/** MCP's resource-not-found application error code (server-defined range). */
const RESOURCE_NOT_FOUND = -32002

/** The fresh service context of one call. */
function contextOf(options: LearningBuiltinOptions): LearningToolContext {
  return {
    store: options.store,
    secrets: options.secrets,
    learning: options.learning,
    clock: options.clock,
    logger: options.logger,
  }
}

async function runCall(
  options: LearningBuiltinOptions,
  name: string,
  rawArguments: Record<string, unknown>,
  signal: AbortSignal,
): Promise<ReturnType<typeof ok>> {
  if (!LEARNING_TOOLS.some((tool) => tool.name === name)) {
    throw new McpError(ErrorCode.InvalidParams, `unknown tool: ${name}`)
  }
  try {
    return ok(await handleLearningTool(contextOf(options), name, rawArguments, signal))
  } catch (error) {
    return learningErrorResult(error)
  }
}

/** One fresh low-level server instance: the eight tools plus the App resource. */
function buildServer(options: LearningBuiltinOptions): Server {
  const server = new Server(
    { name: 'infinia-learning', version: options.appVersion },
    {
      capabilities: { tools: {}, resources: {} },
      instructions:
        'The Learning Progress viewer: study hours against the required hours, the course list and per-courseware ' +
        'progress from the enterprise learning platform. Strictly read-only — it never enters a course or reports ' +
        'study time, and the PASSKEY never appears in any answer.',
    },
  )
  const tools = LEARNING_TOOLS.map(sdkToolOf)
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }))
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    return await runCall(options, request.params.name, request.params.arguments ?? {}, extra.signal)
  })
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [{ uri: LEARNING_RESOURCE_URI, name: 'Learning Progress', mimeType: LEARNING_APP_MIME }],
  }))
  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    if (request.params.uri !== LEARNING_RESOURCE_URI) {
      throw new McpError(RESOURCE_NOT_FOUND, `Resource not found: ${request.params.uri}`)
    }
    // No `_meta`: the App resource declares no csp and no permissions (R26).
    return { contents: [{ uri: LEARNING_RESOURCE_URI, mimeType: LEARNING_APP_MIME, text: options.uiHtml }] }
  })
  return server
}

/**
 * The `learning` built-in server definition (S-07 R31): `attach` builds a
 * fresh server instance per call so every (re)connect serves its own
 * in-memory pair. The composition root builds it with the real ports.
 */
export function createLearningBuiltinDefinition(options: LearningBuiltinOptions): BuiltinServerDefinition {
  return {
    id: LEARNING_SERVER_ID,
    name: 'Learning Progress',
    attach: async (transport: Transport) => {
      await buildServer(options).connect(transport)
    },
  }
}
