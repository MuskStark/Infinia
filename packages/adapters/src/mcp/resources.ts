import { ReadResourceResultSchema } from '@modelcontextprotocol/sdk/types.js'

import type {
  JsonValue,
  McpOperationOptions,
  McpReadResourceResult,
} from '@infinia/v2-protocol'

import type { JsonRpcClient } from './json-rpc.js'
import { McpCancelledError, McpRequestTimeoutError, McpRpcError } from './json-rpc.js'

/**
 * The `resources/read` leg of the connection (S-07 R29, 〔2026-12-10〕): the
 * App UI resources of the MCP Apps extension. Split out of `connection.ts` to
 * keep every file under the 500-line rule; `McpConnection.readResource`
 * performs the connected-state check and delegates here.
 */

interface CallError {
  code: string
  message: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The `resources` capability declared at initialize (R29 gate). */
export function hasResourcesCapability(client: JsonRpcClient): boolean {
  const capabilities = client.serverCapabilities
  if (capabilities === undefined) return false
  return isRecord(capabilities['resources'])
}

/**
 * R29 mapping for `resources/read`: the deadline and abort codes match
 * `callTool`; a JSON-RPC error answer is how a server rejects an unknown
 * URI, so it resolves `RESOURCE_NOT_FOUND` (R29: 404, not 502).
 */
function readErrorOf(serverId: string, uri: string, error: unknown, timeoutMs: number): CallError {
  if (error instanceof McpRequestTimeoutError) {
    return {
      code: 'UPSTREAM_TIMEOUT',
      message: `resources/read '${uri}' timed out after ${timeoutMs}ms`,
    }
  }
  if (error instanceof McpCancelledError) {
    return { code: 'UPSTREAM_CANCELLED', message: `resources/read '${uri}' was cancelled` }
  }
  if (error instanceof McpRpcError) {
    return {
      code: 'RESOURCE_NOT_FOUND',
      message: `resource '${uri}' was not found on server '${serverId}'`,
    }
  }
  // McpClosedError and transport send failures: not connected any more.
  return { code: 'MCP_NOT_CONNECTED', message: `server '${serverId}' is not connected` }
}

/**
 * Send `resources/read` through the same request path as `callTool`, with the
 * same timeout and abort handling, and map the outcome to the R29 codes.
 * Never throws. Only the first content item whose `uri` matches counts;
 * `blob` content or a MIME type other than `text/html` is
 * `RESOURCE_UNSUPPORTED`; `meta` is the content item's `_meta` (`{}` when
 * absent).
 */
export async function readAppResource(
  client: JsonRpcClient,
  serverId: string,
  uri: string,
  options: McpOperationOptions | undefined,
  fallbackTimeoutMs: number,
): Promise<McpReadResourceResult> {
  if (!hasResourcesCapability(client)) {
    return {
      ok: false,
      error: {
        code: 'RESOURCE_NOT_FOUND',
        message: `server '${serverId}' does not declare the resources capability`,
      },
    }
  }
  const timeoutMs = options?.timeoutMs ?? fallbackTimeoutMs
  let result: Record<string, unknown>
  try {
    result = await client.request(
      'resources/read',
      { uri },
      {
        timeoutMs,
        ...(options?.signal !== undefined ? { signal: options.signal } : {}),
      },
    )
  } catch (error) {
    return { ok: false, error: readErrorOf(serverId, uri, error, timeoutMs) }
  }
  const parsed = ReadResourceResultSchema.safeParse(result)
  if (!parsed.success) {
    return {
      ok: false,
      error: { code: 'UPSTREAM_MCP_FAILED', message: 'resources/read returned an invalid result' },
    }
  }
  const item = parsed.data.contents.find((content) => content.uri === uri)
  if (item === undefined) {
    return {
      ok: false,
      error: {
        code: 'RESOURCE_NOT_FOUND',
        message: `resource '${uri}' was not found on server '${serverId}'`,
      },
    }
  }
  const mimeType = item.mimeType ?? ''
  if (!('text' in item) || !(mimeType === 'text/html' || mimeType.startsWith('text/html;'))) {
    return {
      ok: false,
      error: { code: 'RESOURCE_UNSUPPORTED', message: `resource '${uri}' is not text/html content` },
    }
  }
  // The content item's `_meta`, `{}` when the item carries none (R29).
  const meta = item._meta
  return {
    ok: true,
    uri,
    mimeType,
    text: item.text,
    meta: isRecord(meta) ? (meta as Record<string, JsonValue>) : {},
  }
}
