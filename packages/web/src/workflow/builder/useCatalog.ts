/*
 * The builder's tool catalog (card E2): `GET /tools/catalog` mapped into the
 * `CatalogTool[]` the contracts share — each entry carries its JSON input
 * schema and its palette category (`categoryOf`). An absent Api (bare
 * previews, tests) yields an empty catalog.
 */
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { Api } from '@infinia/v2-client'

import { useOptionalApi } from '../../chat/session/api.js'
import type { CatalogTool } from './contracts.js'
import { categoryOf, isHiddenTool } from './model.js'
import { localizeCatalog } from './toolCopy.js'

const CATALOG_QUERY_KEY = ['tools', 'catalog'] as const

/** A catalog entry's `inputSchema` narrowed to an object schema, else null. */
function objectSchemaOf(inputSchema: unknown): Record<string, unknown> | null {
  return typeof inputSchema === 'object' && inputSchema !== null && !Array.isArray(inputSchema)
    ? (inputSchema as Record<string, unknown>)
    : null
}

/**
 * The workflow-callable tools with their input schemas and palette
 * categories; an absent API → an empty catalog.
 */
export function useCatalog(apiOverride?: Api | null | undefined): CatalogTool[] {
  const contextApi = useOptionalApi()
  const api = apiOverride ?? contextApi
  const { t, i18n } = useTranslation()

  const catalogQuery = useQuery({
    queryKey: CATALOG_QUERY_KEY,
    enabled: api !== null,
    queryFn: async () => (await api?.tools.catalog()) ?? { items: [], nextCursor: null },
  })
  const raw: CatalogTool[] = (catalogQuery.data?.items ?? []).map((item) => ({
    name: item.name,
    description: item.description,
    schema: objectSchemaOf(item.inputSchema),
    // `categoryOf` consults its known map first; catalog entries carry no
    // category of their own, so unknown tools land in `other`.
    category: categoryOf(item.name, []),
    // Session-oriented agent tools stay behind the palette's "Show all tools".
    ...(isHiddenTool(item.name) ? { hidden: true } : {}),
  }))
  // The UI language's copy for the documented builtin tools.
  return localizeCatalog(raw, { t: (key: string) => t(key), exists: (key: string) => i18n.exists(key) })
}
