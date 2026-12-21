import { createNodeFsPort, McpClientAdapter } from '@infinia/v2-adapters'
import { McpServerService } from '@infinia/v2-agent'
import type { McpBuiltinDefinition, ResolveChat, SessionPermissionContext, ToolRegistry } from '@infinia/v2-agent'
import type { Clock, Event, Logger, StorePort } from '@infinia/v2-protocol'

import { readAppBundle } from './app-bundles.js'
import { builtinEntries } from './builtins/index.js'
import type { InMemoryEventBus } from '@infinia/v2-server'

import { createMcpCallbacks } from './mcp-callbacks.js'
import type { McpCallbackHandle } from './mcp-callbacks.js'

/**
 * The MCP block of the composition root (宿主接线卡 item 1, S-07): the
 * adapter owns connections, the service owns the directory and projects
 * tools into the shared registry; every `mcp.server.updated` frame goes onto
 * the bus. The callback glue (card MCP 收尾) wraps the adapter as the
 * runtime: projected tools name their session turn at callTool time, so
 * sampling/elicitation attribute to the owning session and approval frames
 * ride the append → publish pipeline. Behaviour-preserving move out of
 * `compose.ts` (same construction order).
 *
 * Card R7.2 (S-07 R31/R32a/R28): the built-in servers (`builtins/`) are
 * ALWAYS declared — their definitions carry the host's real `FsPort` and the
 * App HTML, so the file reading stays in this composition root, and the
 * workspace root is resolved PER CALL from the call's session (R32a: the
 * owning project's directory, else the host binding). The service learns
 * the builtins through its `{id, name}` declaration table and the R28 session
 * permission facts through the late-bound accessor (the session service is
 * wired one block later in `compose.ts`).
 *
 * Card R9.9 (S-07 R11 / R28 修订): the excel builtin declares which of its
 * calls reach outside the workspace — those whose paths are absolute
 * (specs/excel R1 / R37) — so the permission decision judges them `outside`.
 * The same rule serves the model's calls and the App-forwarded ones.
 */

export interface McpWiringInput {
  store: StorePort
  clock: Clock
  /** The shared registry the projections join (宿主接线卡 item 1). */
  registry: ToolRegistry
  /** Client version advertised by the adapter (and the builtin server). */
  version: string
  logger: Logger
  /** Model resolution for sampling (R13); the composition root binds providers. */
  resolveChat: ResolveChat
  bus: InMemoryEventBus
  /**
   * The append → publish pipeline (card 快照接线) the callback frames ride;
   * the composition root binds `wireBoot`'s frame writer (TDZ-safe closure).
   */
  publishFrame: (event: Event) => Promise<void>
  /**
   * Card R7.2 (specs/mcp R32a): the workspace root of a call's session — the
   * owning project's directory, else the live host binding (`''` = unbound);
   * `null` for a call without a session reads the host binding.
   */
  resolveWorkspaceRoot: (sessionId: string | null) => Promise<string>
  /**
   * Card R6.5 (R28): the session permission facts accessor — the
   * composition root binds `SessionService.sessionPermission`, which is
   * constructed one block after this wiring.
   */
  sessionPermission?: ((sessionId: string) => SessionPermissionContext | null) | undefined
  /**
   * 〔2026-12-11 修订 · 卡 R8.5〕(S-07 R28 修订): the default facts of a
   * no-session App call (`sessionId: null`, the tools page) — the
   * composition root binds `SessionService.defaultPermission`, `null` until
   * then.
   */
  defaultPermission?: (() => SessionPermissionContext | null) | undefined
  /**
   * Card R9.8 (specs/mcp R36): the directory a filesystem server that names
   * none is launched with — the composition root binds the host's
   * environment-dependent default (`filesystem-default.ts`); absent, every
   * record launches as written.
   */
  filesystemDefaultDirectory?: (() => string | null) | undefined
  /**
   * Card R10.19 (specs/packages R10): the host's Node executable, which
   * package servers (R6-shaped ids) launch their `.mjs`/`.js`/`.cjs` entry
   * with. The composition root always provides `process.execPath`.
   */
  nodeExecutable?: (() => string) | undefined
  /**
   * Card R6.5: overrides the excel wizard HTML (tests); by default the
   * built `packages/excel-app` bundle is read through `app-bundles.ts`.
   */
  uiHtml?: string | undefined
  /**
   * specs/mail (S-28): the host's data directory — the mail builtin's
   * credential key file lives under `<dataDir>/mail/credential.key`. The
   * composition root always provides it.
   */
  dataDir?: string | undefined
}

export interface McpWiring {
  /** The adapter handle; `dispose()` releases every connection. */
  mcpClient: McpClientAdapter
  /** The MCP server directory service (宿主接线卡 item 1). */
  mcp: McpServerService
  /** The callback glue (card MCP 收尾), already attached to the adapter. */
  mcpCallbacks: McpCallbackHandle
}

/**
 * The built-in servers (specs/mcp R31): registered UNCONDITIONALLY — no host
 * workspace is required (the desktop shell starts without `--workspace`);
 * each call resolves its workspace root from its session (R32a). The table
 * lives in `builtins/`; the App HTML is resolved per location by
 * `app-bundles.ts` (source checkout or packaged app).
 * 〔2026-12-21〕the table replaced the hard-wired excel-only registration.
 */
export function wireMcp(wiring: McpWiringInput): McpWiring {
  const mcpClient = new McpClientAdapter({ clientVersion: wiring.version, logger: wiring.logger })
  const entries = builtinEntries({
    fs: createNodeFsPort(),
    store: wiring.store,
    clock: wiring.clock,
    logger: wiring.logger,
    version: wiring.version,
    resolveWorkspaceRoot: wiring.resolveWorkspaceRoot,
    appBundle: (name) => readAppBundle(name, wiring.logger),
    ...(wiring.uiHtml !== undefined ? { uiHtmlOverride: wiring.uiHtml } : {}),
    ...(wiring.dataDir !== undefined ? { dataDir: wiring.dataDir } : {}),
  })
  for (const entry of entries) mcpClient.registerBuiltin(entry.definition)
  const builtins: McpBuiltinDefinition[] = entries.map((entry) => ({
    id: entry.id,
    name: entry.name,
    reachesOutside: entry.reachesOutside,
  }))
  const mcpCallbacks = createMcpCallbacks({
    adapter: mcpClient,
    clock: wiring.clock,
    logger: wiring.logger,
    resolveChat: wiring.resolveChat,
    // Self-reference mirrors the pre-split code: the closure only runs once
    // `mcp` below exists (approval titles need the directory's display name).
    serverName: (serverId) => mcp.name(serverId),
    publishFrame: (event) => wiring.publishFrame(event),
  })
  const mcp = new McpServerService({
    store: wiring.store,
    clock: wiring.clock,
    registry: wiring.registry,
    runtime: mcpCallbacks.runtime,
    builtins,
    ...(wiring.sessionPermission !== undefined ? { sessionPermission: wiring.sessionPermission } : {}),
    ...(wiring.defaultPermission !== undefined ? { defaultPermission: wiring.defaultPermission } : {}),
    ...(wiring.filesystemDefaultDirectory !== undefined
      ? { filesystemDefaultDirectory: wiring.filesystemDefaultDirectory }
      : {}),
    ...(wiring.nodeExecutable !== undefined ? { nodeExecutable: wiring.nodeExecutable } : {}),
    publish: (event: Event) => wiring.bus.publish(event),
  })
  mcpCallbacks.attach()
  return { mcpClient, mcp, mcpCallbacks }
}
