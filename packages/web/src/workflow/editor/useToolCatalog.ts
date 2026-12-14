/*
 * Tool catalog for the tool node's dropdown (ui-workflow R18): `GET /tools/catalog`
 * (card W6) — every tool a workflow `tool` node may call, with its JSON
 * input schema. Entries whose schema is not an object are left out server side.
 */
import { useQuery } from '@tanstack/react-query'
import type { Api } from '@infinia/v2-client'

import { useOptionalApi } from '../../chat/session/api.js'

/** One catalog entry the ToolForm renders. */
export interface ToolCatalogEntry {
  /** The tool name the graph's `tool` field stores. */
  name: string
  /** JSON Schema of the input. */
  schema: Record<string, unknown> | null
}

const CATALOG_QUERY_KEY = ['tools', 'catalog'] as const

/** The workflow-callable tools with their input schemas; an absent API → an empty catalog. */
export function useToolCatalog(apiOverride?: Api | null | undefined): ToolCatalogEntry[] {
  const contextApi = useOptionalApi()
  const api = apiOverride ?? contextApi

  const catalogQuery = useQuery({
    queryKey: CATALOG_QUERY_KEY,
    enabled: api !== null,
    queryFn: async () => (await api?.tools.catalog()) ?? { items: [], nextCursor: null },
  })
  return (catalogQuery.data?.items ?? []).map((item) => {
    const schema =
      typeof item.inputSchema === 'object' && item.inputSchema !== null && !Array.isArray(item.inputSchema)
        ? (item.inputSchema as Record<string, unknown>)
        : null
    return { name: item.name, schema }
  })
}

/**
 * The `properties` of a tool's input schema. `null` when the tool is not in
 * the catalog — the caller degrades to free-text parameter names.
 */
export function schemaProperties(entry: ToolCatalogEntry | undefined): string[] | null {
  if (entry === undefined || entry.schema === null) return null
  const properties = (entry.schema as { properties?: unknown }).properties
  if (typeof properties !== 'object' || properties === null || Array.isArray(properties)) return null
  return Object.keys(properties as Record<string, unknown>)
}
