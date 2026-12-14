import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'

import type { BuiltinServerDefinition } from './types.js'
import { messageOf } from './types.js'

/**
 * `tools/call` `_meta` key carrying the call's session to a built-in server
 * (specs/mcp R32a). Written only on built-in connections; MCP `_meta` allows
 * extension keys.
 */
export const BUILTIN_SESSION_META_KEY = 'infinia/sessionId'

/**
 * Built-in MCP server hosting (S-07 R31, 〔2026-12-10〕): every (re)connect of
 * a `transport: 'builtin'` connection gets a fresh in-memory pair — the
 * definition's `attach` connects a new server instance to the server end,
 * the client end joins the exact stdio/http/sse handshake, listing and call
 * pipeline, so projections, capability mapping and fail-closed behavior are
 * identical to external servers. Split out of `connection.ts`/`adapter.ts`
 * for the 500-line rule.
 */

/**
 * Connects one builtin definition and returns the client-side end of a fresh
 * in-memory pair. Closing the returned transport closes the server end too,
 * which is how a disable (R31/E25) shuts the hosted server instance down.
 */
export async function createBuiltinClientTransport(
  definition: BuiltinServerDefinition,
): Promise<Transport> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  try {
    await definition.attach(serverTransport)
  } catch (error) {
    await clientTransport.close().catch(() => {})
    throw new Error(
      `built-in MCP server '${definition.id}' failed to attach: ${messageOf(error)}`,
    )
  }
  return clientTransport
}
