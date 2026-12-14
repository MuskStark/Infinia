import { ListToolsResultSchema } from '@modelcontextprotocol/sdk/types.js'

import type { TestResult } from '@infinia/v2-protocol'

import { buildTransport } from './transports.js'
import { JsonRpcClient, McpRequestTimeoutError } from './json-rpc.js'
import { CONNECT_TIMEOUT_MS, messageOf, type McpConnectionConfig } from './types.js'

/**
 * One-shot connection probe behind `POST /mcp/servers/:id/test` (S-07 R19):
 * build a channel, initialize, take the first `tools/list` page, close —
 * entirely independent of any resident connection (R2/R24). It resolves
 * `{ ok, latencyMs }` or `{ ok:false, error }` and never throws; an
 * unreachable upstream is a result, not an HTTP error.
 */
export async function probeMcpServer(
  config: McpConnectionConfig,
  options: { timeoutMs?: number } = {},
): Promise<TestResult> {
  const timeoutMs = options.timeoutMs ?? CONNECT_TIMEOUT_MS
  const started = Date.now()
  let transport
  try {
    transport = buildTransport(config)
  } catch (error) {
    return {
      ok: false,
      error: { code: 'UPSTREAM_MCP_FAILED', message: messageOf(error) },
    }
  }
  let client: JsonRpcClient
  try {
    client = await JsonRpcClient.connect(transport, { timeoutMs, clientVersion: '0.0.0' })
  } catch (error) {
    return {
      ok: false,
      error: {
        code: error instanceof McpRequestTimeoutError ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_MCP_FAILED',
        message: messageOf(error),
      },
    }
  }
  try {
    const result = await client.request('tools/list', {}, { timeoutMs })
    const parsed = ListToolsResultSchema.safeParse(result)
    if (!parsed.success) {
      return {
        ok: false,
        error: { code: 'UPSTREAM_MCP_FAILED', message: 'tools/list returned an invalid result' },
      }
    }
    return { ok: true, latencyMs: Date.now() - started }
  } catch (error) {
    return {
      ok: false,
      error: {
        code: error instanceof McpRequestTimeoutError ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_MCP_FAILED',
        message: messageOf(error),
      },
    }
  } finally {
    await client.close().catch(() => {})
  }
}
