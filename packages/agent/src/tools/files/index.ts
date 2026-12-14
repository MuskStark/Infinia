import type { ToolRegistry } from '../registry.js'
import type { Tool } from '../types.js'
import { createEditFileTool } from './edit-file/index.js'
import { createListDirTool } from './list-dir/index.js'
import { createReadFileTool } from './read-file/index.js'
import { createSearchTool } from './search/index.js'
import { createWriteFileTool } from './write-file/index.js'

/**
 * Built-in file tools, batch one (card R1.9, specs/tools/builtin.md 清单):
 * read-file, write-file, edit-file, list-dir, search — every one of them
 * read+workspace. The root barrel's exports are wired by review; this module
 * is the single registration seam for the batch.
 */

/** The five file tools in builtin.md order (清单 table). */
export function createFileTools(): Tool[] {
  return [
    createReadFileTool(),
    createWriteFileTool(),
    createEditFileTool(),
    createListDirTool(),
    createSearchTool(),
  ]
}

/** Register the batch under their builtin.md names (duplicate-free registry). */
export function registerFileTools(registry: ToolRegistry): void {
  for (const tool of createFileTools()) registry.register(tool)
}
