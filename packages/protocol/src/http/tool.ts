import { z } from 'zod'

import { ListEnvelopeSchema, type ListEnvelope } from './common.js'
import { JsonValueSchema } from './workflow.js'

/**
 * Tool catalog contracts (specs/http 路由表「工具」〔2026-12-15 补 · 卡 W6〕):
 * `GET /api/v1/tools/catalog` — the workflow editor's tool dropdown source
 * (ui-workflow R18 工具). One entry per tool a workflow `tool` node may call;
 * the server only lists tools whose JSON input schema is an object, and the
 * `workflow` tool itself never appears (graphs naming it fail compilation).
 */

export const ToolCatalogEntrySchema = z.strictObject({
  name: z.string(),
  description: z.string(),
  /** The tool input's JSON Schema (`type: "object"` on every listed entry). */
  inputSchema: JsonValueSchema,
})
export type ToolCatalogEntry = z.infer<typeof ToolCatalogEntrySchema>

/** GET /tools/catalog — `{ items: ToolCatalogEntry[], nextCursor }` (uncached, unpaginated). */
export const ToolCatalogSchema = ListEnvelopeSchema(ToolCatalogEntrySchema)
export type ToolCatalog = ListEnvelope<ToolCatalogEntry>
