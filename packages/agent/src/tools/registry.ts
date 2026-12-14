import { z } from 'zod'

import type { ChatTool, JsonValue } from '@infinia/v2-protocol'

import type { Capability } from '../permission/index.js'
import type { Tool } from './types.js'

/**
 * Tool registry (plan §3.5, spec S-02 §接口/概念, card R1.7): a name → tool
 * map for built-ins and MCP projections. Registration is the only mutation;
 * `snapshot` hands out a sorted, read-only catalog view. Duplicate names fail
 * loudly and leave the original entry untouched (S-02 R1, E2).
 */

/** Grammar of the two legal name families (S-02 R1). */
const BUILTIN_NAME = /^[a-z][a-z0-9-]{0,63}$/
const MCP_PROJECTION_NAME = /^mcp__[a-z0-9-]{1,64}__[a-z0-9_-]{1,64}$/

/** Thrown when registering a name that is already present (S-02 E2). */
export class RegistryConflict extends Error {
  readonly toolName: string

  constructor(toolName: string) {
    super(`tool "${toolName}" is already registered`)
    this.name = 'RegistryConflict'
    this.toolName = toolName
  }
}

/** Thrown when a name matches neither legal grammar (S-02 R1). */
export class InvalidToolNameError extends Error {
  readonly toolName: string

  constructor(toolName: string) {
    super(`tool "${toolName}" matches neither the built-in nor the MCP projection name grammar`)
    this.name = 'InvalidToolNameError'
    this.toolName = toolName
  }
}

/** One read-only catalog entry (S-02 §接口). */
export interface CatalogEntry {
  name: string
  description: string
  /** The `inputSchema` converted to JSON Schema (S-02 R2). */
  parameters: Record<string, JsonValue>
  capability: Capability
}

function isLegalName(name: string): boolean {
  return BUILTIN_NAME.test(name) || MCP_PROJECTION_NAME.test(name)
}

/** Lexicographic name order (S-02 R2 字典序). */
function byName(a: CatalogEntry, b: CatalogEntry): number {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0
}

/**
 * The registry. Entries are stored erased to `Tool<unknown>`: the stored
 * `inputSchema` still validates every input at run time, so the erasure is
 * safe (S-02 R4 pipeline validates before executing).
 */
export class ToolRegistry {
  private readonly byName = new Map<string, Tool<unknown>>()

  /**
   * Adds a tool. A conflicting name throws `RegistryConflict` and leaves the
   * original entry unchanged (S-02 R1, E2); a name outside the R1 grammar
   * throws `InvalidToolNameError`.
   */
  register<I>(tool: Tool<I>): void {
    if (!isLegalName(tool.name)) throw new InvalidToolNameError(tool.name)
    if (this.byName.has(tool.name)) throw new RegistryConflict(tool.name)
    this.byName.set(tool.name, tool as unknown as Tool<unknown>)
  }

  /**
   * Removes a tool (MCP projection lifecycle, S-07 E4/E15: disconnect,
   * disable, delete and list-changed drops leave the catalog immediately).
   * Resolves `true` when the name existed; re-registering afterwards is a
   * fresh registration. Unknown names are no-ops.
   */
  unregister(name: string): boolean {
    return this.byName.delete(name)
  }

  /** The registered tool, or `undefined` (S-02 §接口). */
  get(name: string): Tool<unknown> | undefined {
    return this.byName.get(name)
  }

  /**
   * Sorted read-only snapshot with `capability` (for gates and UI); project
   * the model-facing view with {@link snapshotToChatTools} (S-02 R2).
   */
  snapshot(): CatalogEntry[] {
    const entries: CatalogEntry[] = []
    for (const tool of this.byName.values()) {
      entries.push({
        name: tool.name,
        description: tool.description,
        parameters: z.toJSONSchema(tool.inputSchema) as unknown as Record<string, JsonValue>,
        capability: tool.capability,
      })
    }
    return entries.sort(byName)
  }
}

/**
 * The list sent to the model carries only `name`/`description`/`parameters`
 * — capability never leaves the core (S-02 R2).
 */
export function snapshotToChatTools(snapshot: readonly CatalogEntry[]): ChatTool[] {
  return snapshot.map((entry) => ({
    name: entry.name,
    description: entry.description,
    parameters: entry.parameters,
  }))
}
