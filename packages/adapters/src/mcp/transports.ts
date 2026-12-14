import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

import { messageOf, type McpConnectionConfig } from './types.js'

/**
 * Transport factory (S-07 R3/R4/R5): one official SDK client transport per
 * configured kind. stdio spawns `command + args` directly (no shell, no env
 * injection — the SDK's default environment allow-list applies) with stderr
 * piped for the R3 logger capture; http and sse POST/GET the configured URL
 * with the statically configured headers. No auto-detection and no fallback
 * between kinds (R5).
 */
export function defaultCreateTransport(config: McpConnectionConfig) {
  switch (config.transport) {
    case 'stdio': {
      if (config.command === undefined || config.command === '') {
        throw new Error('stdio transport requires a command')
      }
      return new StdioClientTransport({
        command: config.command,
        ...(config.args === undefined ? {} : { args: [...config.args] }),
        stderr: 'pipe',
      })
    }
    case 'http': {
      if (config.url === undefined || config.url === '') {
        throw new Error('http transport requires a url')
      }
      return new StreamableHTTPClientTransport(new URL(config.url), {
        ...(config.headers === undefined ? {} : { requestInit: { headers: { ...config.headers } } }),
      })
    }
    case 'sse': {
      if (config.url === undefined || config.url === '') {
        throw new Error('sse transport requires a url')
      }
      return new SSEClientTransport(new URL(config.url), {
        ...(config.headers === undefined ? {} : { requestInit: { headers: { ...config.headers } } }),
      })
    }
    case 'builtin': {
      // Built-in servers are hosted by the adapter against registered
      // definitions (R31); this factory alone cannot create one.
      throw new Error('builtin transport requires a registered built-in server definition')
    }
    default: {
      throw new Error(`unknown MCP transport: ${String(config.transport)}`)
    }
  }
}

/** Builds a transport through the configured factory, mapping failures. */
export function buildTransport(config: McpConnectionConfig): ReturnType<typeof defaultCreateTransport> {
  try {
    return defaultCreateTransport(config)
  } catch (error) {
    throw new Error(`failed to build MCP transport: ${messageOf(error)}`)
  }
}
