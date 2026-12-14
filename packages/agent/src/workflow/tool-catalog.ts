import type { ToolCatalogEntry } from '@infinia/v2-protocol'

import type { ToolRegistry } from '../tools/registry.js'

/**
 * The workflow tool-node catalog (ui-workflow R18 工具〔2026-12-15 补 · 卡
 * W6〕): every tool a workflow `tool` node may call, drawn from the same
 * registry the engine resolves node tool names against (compile's
 * `UNKNOWN_TOOL` check and the executor's lookup). Two entries never appear:
 * the `workflow` tool itself — graphs naming it fail compilation with
 * `WORKFLOW_TOOL` (S-10 §工具) — and tools whose JSON input schema is not an
 * object (R18 只列输入 schema 为对象的工具). Sorted by name (registry
 * snapshot order).
 */
export function workflowToolCatalog(registry: ToolRegistry): ToolCatalogEntry[] {
  const entries: ToolCatalogEntry[] = []
  for (const entry of registry.snapshot()) {
    if (entry.name === 'workflow') continue
    if (entry.parameters['type'] !== 'object') continue
    entries.push({ name: entry.name, description: entry.description, inputSchema: entry.parameters })
  }
  return entries
}
