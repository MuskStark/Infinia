import { ToolCatalogSchema, type ToolCatalog } from '@infinia/v2-protocol'

import { fetchResource, type ApiContext, type RequestOptions } from './http.js'

/**
 * Tool catalog routes (specs/http 路由表「工具」〔2026-12-15 补 · 卡 W6〕,
 * ui-workflow R18 工具): the workflow editor's tool dropdown source — every
 * tool a workflow `tool` node may call whose input schema is an object.
 */

export function createToolsApi(ctx: ApiContext) {
  return {
    /** GET /tools/catalog. */
    catalog(options: RequestOptions = {}): Promise<ToolCatalog> {
      return fetchResource(ctx, ToolCatalogSchema, 'GET', '/api/v1/tools/catalog', {}, options.signal)
    },
  }
}

export type ToolsApi = ReturnType<typeof createToolsApi>
