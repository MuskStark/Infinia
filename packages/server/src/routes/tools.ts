import type { ToolCatalogEntry } from '@infinia/v2-protocol'
import type { FastifyInstance } from 'fastify'

/**
 * Tool catalog route (specs/http 路由表「工具」〔2026-12-15 补 · 卡 W6〕,
 * ui-workflow R18 工具): the workflow editor's tool dropdown source — exactly
 * the tools a workflow `tool` node may call (the same registry the engine
 * resolves node names against), restricted to tools whose input schema is an
 * object. The list is computed per request, so MCP projection lifecycle is
 * reflected without a restart. Like every `/api/v1` route it sits behind the
 * bearer-token hook (S-15 R1); there is no error answer but the global ones.
 */

export interface ToolCatalogRouteDeps {
  /** The agent-side catalog (workflow tool-node set), sorted by name. */
  catalog(): ToolCatalogEntry[] | Promise<ToolCatalogEntry[]>
}

export function registerToolCatalogRoute(app: FastifyInstance, deps: ToolCatalogRouteDeps): void {
  app.get('/api/v1/tools/catalog', async () => ({ items: await deps.catalog(), nextCursor: null }))
}
