/*
 * Construction options of the MCP server directory service (S-07). Moved
 * verbatim out of `service.ts` (card R10.3, 500-line budget): same fields,
 * same docs — the only addition is the host Node provider of specs/packages
 * R10. `service.ts` re-exports the type unchanged, so `mcp/index.ts` needs
 * no edit.
 */
import type { Clock, Event, StorePort } from '@infinia/v2-protocol'

import type { ToolRegistry } from '../tools/index.js'
import type { SessionPermissionContext } from '../session/permission-context.js'

import type { McpBuiltinDefinition } from './service-builtin.js'
import type { McpRuntimePort } from './types.js'

/** Construction options of the MCP server directory service; all I/O injected. */
export interface McpServerServiceOptions {
  store: StorePort
  clock: Clock
  registry: ToolRegistry
  runtime: McpRuntimePort
  /**
   * R31 (〔2026-12-10〕): the composition-root builtin definitions. Their
   * `enabled` flags persist under `mcp/builtin/<id>/enabled` (default true);
   * the records themselves are never stored.
   */
  builtins?: readonly McpBuiltinDefinition[] | undefined
  /**
   * R28 (〔2026-12-10〕): the session permission facts of an App-forwarded
   * call, `null` for an unknown session. The composition root binds
   * `SessionService.sessionPermission` in a later card.
   */
  sessionPermission?: ((sessionId: string) => SessionPermissionContext | null) | undefined
  /**
   * 〔2026-12-11 修订 · 卡 R8.5〕 The default facts of a no-session App call
   * (`sessionId: null`, the tools page), `null` when the host provides none.
   * The composition root binds `SessionService.defaultPermission`.
   */
  defaultPermission?: (() => SessionPermissionContext | null) | undefined
  /**
   * R36 (〔2026-12-12〕, card R9.8): the directory a filesystem server that
   * names none is launched with. The composition root binds the
   * environment-dependent default and creates it on first use; it is asked
   * only when a record needs it. Absent or answering `null`, the record
   * launches as written.
   */
  filesystemDefaultDirectory?: (() => string | null) | undefined
  /**
   * Card R10.3 (specs/packages R10): provider of the host's Node executable.
   * A package server (R6-shaped id) whose entry is a `.mjs` / `.js` / `.cjs`
   * file is launched through it — command = the executable, args = the entry
   * path plus the manifest args. Absent, such an entry launches as written
   * and the runtime reports the launch failure.
   */
  nodeExecutable?: (() => string) | undefined
  /**
   * Global-frame publisher (the composition root wires the event bus). Every
   * `mcp.server.updated` frame this service produces — CRUD results *and*
   * background connection transitions — flows through it; CRUD methods also
   * return their frame for callers that publish themselves.
   */
  publish?: (event: Event) => void
}
