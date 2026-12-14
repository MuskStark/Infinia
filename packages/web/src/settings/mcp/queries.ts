// Server-data hooks for the MCP settings page (F4.5) and the extensions
// overview (F4.6): the server list (live status per S-07) and the per-server
// tool catalogue (R20). The list query never connects; the tools query may
// answer 502 UPSTREAM_MCP_FAILED, surfaced through the query error.
import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import type { Api, ApiError } from '@infinia/v2-client'
import type { McpServerList, McpToolList } from '@infinia/v2-protocol'

import { useOptionalApi } from '../../chat/session/api.js'

export const MCP_SERVERS_QUERY_KEY = ['mcp', 'servers'] as const

/** Cache key of one server's tool list; invalidated after connection edits. */
export function mcpToolsQueryKey(serverId: string): readonly unknown[] {
  return ['mcp', 'servers', serverId, 'tools']
}

function requireApi(api: Api | null): Api {
  if (api === null) {
    throw new Error('this query needs an Api provider or override; it is disabled without one')
  }
  return api
}

/** GET /mcp/servers — the live list including status/lastError. */
export function useMcpServersQuery(apiOverride?: Api | null): UseQueryResult<McpServerList, ApiError> {
  const contextApi = useOptionalApi()
  const api = apiOverride ?? contextApi
  return useQuery<McpServerList, ApiError>({
    queryKey: MCP_SERVERS_QUERY_KEY,
    enabled: api !== null,
    queryFn: ({ signal }) => requireApi(api).mcp.listMcpServers({}, { signal }),
  })
}

/** GET /mcp/servers/:id/tools — R20 connects on demand; 502 on failure. */
export function useMcpToolsQuery(
  serverId: string,
  apiOverride?: Api | null,
): UseQueryResult<McpToolList, ApiError> {
  const contextApi = useOptionalApi()
  const api = apiOverride ?? contextApi
  return useQuery<McpToolList, ApiError>({
    queryKey: mcpToolsQueryKey(serverId),
    enabled: api !== null,
    queryFn: ({ signal }) => requireApi(api).mcp.listMcpTools(serverId, {}, { signal }),
  })
}
