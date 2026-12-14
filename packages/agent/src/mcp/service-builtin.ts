import type { McpServer, McpStatus, StorePort, UpdateMcpServerBody } from '@infinia/v2-protocol'

/**
 * Built-in server records (S-07 R31, card R6.4 §5): the composition root
 * declares them (`{id, name}`); the directory service persists only their
 * `enabled` flag — under `mcp/builtin/<id>/enabled`, default `true` — and
 * renders them as `McpServer` resources with `transport: 'builtin'`. They
 * are never stored as user records: `create` refuses the transport, `remove`
 * refuses the id, and only `enabled` may be PATCHed.
 */

/** One composition-root builtin definition (R31: `{id, name, factory}`). */
export interface McpBuiltinDefinition {
  id: string
  name: string
  /**
   * 〔2026-12-12 实施修订 · 卡 R9.9〕Whether ONE call's arguments reach outside
   * the workspace (S-07 R11 修订). A builtin's tools are workspace-confined
   * (R32), so they project scope `workspace`; a call this hook reports true
   * is judged with scope `outside` instead. Absent → every call stays inside.
   */
  reachesOutside?: ((tool: string, args: unknown) => boolean) | undefined
}

/** Store key prefix of the persisted builtin `enabled` flags. */
export const MCP_BUILTIN_ENABLED_PREFIX = 'mcp/builtin/'

/** The store key of one builtin's `enabled` flag (`mcp/builtin/<id>/enabled`). */
export function builtinEnabledKey(id: string): string {
  return `${MCP_BUILTIN_ENABLED_PREFIX}${id}/enabled`
}

/** The builtin slice of the directory: definitions plus their persisted flags. */
export class BuiltinServers {
  private readonly definitions: readonly McpBuiltinDefinition[]

  constructor(definitions: readonly McpBuiltinDefinition[] | undefined) {
    this.definitions = definitions ?? []
  }

  all(): readonly McpBuiltinDefinition[] {
    return this.definitions
  }

  definition(serverId: string): McpBuiltinDefinition | undefined {
    return this.definitions.find((definition) => definition.id === serverId)
  }

  has(serverId: string): boolean {
    return this.definition(serverId) !== undefined
  }

  /** R11 修订: whether one call of a builtin reaches outside the workspace (false without the declaration). */
  reachesOutside(serverId: string, tool: string, args: unknown): boolean {
    return this.definition(serverId)?.reachesOutside?.(tool, args) ?? false
  }

  /** The persisted flag, defaulting to `true` when unset (R31). */
  async enabled(store: StorePort, serverId: string): Promise<boolean> {
    const raw = await store.get(builtinEnabledKey(serverId))
    return raw !== false
  }

  async setEnabled(store: StorePort, serverId: string, enabled: boolean): Promise<void> {
    await store.set(builtinEnabledKey(serverId), enabled)
  }
}

/** The first PATCH field a builtin does not accept (R31: only `enabled`). */
export function firstIllegalBuiltinField(body: UpdateMcpServerBody): string | undefined {
  if (body.name !== undefined) return 'name'
  if (body.command !== undefined) return 'command'
  if (body.args !== undefined) return 'args'
  if (body.url !== undefined) return 'url'
  if (body.headers !== undefined) return 'headers'
  return undefined
}

/** The live `McpServer` resource of a builtin (R31: transport 'builtin'). */
export function builtinServerRecord(definition: McpBuiltinDefinition, enabled: boolean, status: McpStatus): McpServer {
  return {
    id: definition.id,
    name: definition.name,
    transport: 'builtin',
    enabled,
    status: status.state,
    ...(status.detail !== undefined ? { lastError: status.detail } : {}),
  }
}
