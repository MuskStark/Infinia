import {
  JsonValueSchema,
  McpServerIdSchema,
  McpServerSchema,
  type Clock,
  type CreateMcpServerBody,
  type Event,
  type JsonValue,
  type McpResourceReadResult,
  type McpServer,
  type McpServerList,
  type McpStatus,
  type McpTool,
  type McpToolCallResult,
  type McpToolList,
  type StorePort,
  type TestResult,
  type UpdateMcpServerBody,
} from '@infinia/v2-protocol'
import { z } from 'zod'

import type { ToolRegistry } from '../tools/index.js'

import { projectMcpTools, uiBindingOf } from './projection.js'
import { BuiltinServers, builtinServerRecord, firstIllegalBuiltinField } from './service-builtin.js'
import type { McpBuiltinDefinition } from './service-builtin.js'
import { McpToolCaller } from './service-call.js'
import type { McpToolCallOptions, McpToolCallOutcome } from './service-call.js'
import { ensureConnected, MCP_APP_MIME, MCP_RESOURCE_MAX_BYTES, throwForPortError, TOOLS_CONNECT_TIMEOUT_MS, utf8Length } from './service-runtime.js'
import { McpServiceError } from './types.js'
import type { McpConnectionConfig, McpRuntimePort, McpToolListing } from './types.js'
import { configOf, isHttpUrl, needsFilesystemDirectory } from './launch-defaults.js'
import type { McpServerServiceOptions } from './service-options.js'
import { StateFrameEmitter } from './service-events.js'

/**
 * MCP server directory service (S-07): CRUD over `StorePort` with the R18
 * validation and side effects, the `mcp.server.updated` frames, the tool
 * projection into the registry catalog (R9/R10/R11) and the R19/R20 route
 * semantics. Storage goes through the injected `StorePort`; every connection
 * concern goes through the injected {@link McpRuntimePort} — the core never
 * spawns processes or opens sockets itself.
 *
 * 〔2026-12-10 修订〕(card R6.4 §5): built-in server records (R31) ride the
 * same service — persisted `enabled` only — and the call/read routes gained
 * the App forwarding (R28) and the App HTML resource read (R29); those flows
 * live in `service-call.ts` / `service-builtin.ts` / `service-runtime.ts`.
 */

/** Key holding the id sequence counter (`m-<seq>` ids, R10 grammar). */
export const MCP_SERVER_SEQ_KEY = 'mcp/servers/seq'
/** Prefix of the persisted server records. */
export const MCP_SERVER_ITEM_PREFIX = 'mcp/servers/item/'
/** Persisted record: the McpServer resource minus the live connection view. */
export const StoredMcpServerSchema = McpServerSchema.omit({ status: true, lastError: true })
export type StoredMcpServer = z.infer<typeof StoredMcpServerSchema>

export const DEFAULT_MCP_PAGE_LIMIT = 50
export const MAX_MCP_PAGE_LIMIT = 200
/** R20 deadline (moved to `service-runtime.ts`; kept importable from here). */
export { TOOLS_CONNECT_TIMEOUT_MS }

export interface McpPageQuery {
  cursor?: string | undefined
  limit?: number | undefined
}

/** Card R10.3: the options live in `service-options.ts` (verbatim move). */
export type { McpServerServiceOptions } from './service-options.js'

export interface McpMutationResult {
  server: McpServer
  event: Event
}

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_MCP_PAGE_LIMIT
  return Math.min(MAX_MCP_PAGE_LIMIT, Math.max(1, Math.floor(limit)))
}

function itemKey(id: string): string {
  return `${MCP_SERVER_ITEM_PREFIX}${id}`
}

/** R22: the tools-route item — original name, description, the binding when present. */
function toolItemOf(listing: McpToolListing): McpTool {
  const ui = uiBindingOf(listing)
  return {
    name: listing.name,
    description: listing.description,
    ...(ui !== undefined
      ? { ui: { resourceUri: ui.resourceUri, ...(ui.visibility !== undefined ? { visibility: [...ui.visibility] } : {}) } }
      : {}),
  }
}

export class McpServerService {
  private readonly store: StorePort
  private readonly clock: Clock
  private readonly registry: ToolRegistry
  private readonly runtime: McpRuntimePort
  private readonly builtins: BuiltinServers
  private readonly caller: McpToolCaller
  private readonly filesystemDefaultDirectory: (() => string | null) | undefined
  /** Card R10.3 (specs/packages R10): the host Node executable provider. */
  private readonly nodeExecutable: (() => string) | undefined
  /** Global `mcp.server.updated` frames (F1.6); moved to `service-events.ts`. */
  private readonly frames: StateFrameEmitter
  /** projected registry name → serverId, for targeted removal. */
  private readonly projectedByServer = new Map<string, string[]>()

  constructor(options: McpServerServiceOptions) {
    this.store = options.store
    this.clock = options.clock
    this.registry = options.registry
    this.runtime = options.runtime
    this.filesystemDefaultDirectory = options.filesystemDefaultDirectory
    this.nodeExecutable = options.nodeExecutable
    this.frames = new StateFrameEmitter(options.clock, options.publish)
    this.builtins = new BuiltinServers(options.builtins)
    this.caller = new McpToolCaller({
      runtime: options.runtime,
      clock: options.clock,
      requireServer: (serverId) => this.requireServer(serverId),
      isBuiltin: (serverId) => this.builtins.has(serverId),
      reachesOutside: (serverId, tool, args) => this.builtins.reachesOutside(serverId, tool, args),
      ...(options.sessionPermission !== undefined ? { sessionPermission: options.sessionPermission } : {}),
      ...(options.defaultPermission !== undefined ? { defaultPermission: options.defaultPermission } : {}),
    })
    this.runtime.onConnectionState((serverId, status) => {
      if (status.state === 'connected') return // projection follows the tool list
      this.dropProjection(serverId)
      this.frames.emit(serverId, status.state)
    })
    this.runtime.onToolsChanged((serverId, listings) => {
      void this.handleToolsChanged(serverId, listings).catch(() => {})
    })
  }

  // --- CRUD (R18, R31 for builtins) ------------------------------------------

  async create(body: CreateMcpServerBody): Promise<McpMutationResult> {
    // Refuse before the seq read: a rejected body must not burn an id.
    this.rejectBuiltinTransport(body)
    return this.persist(await this.nextId(), body)
  }

  /**
   * 〔2026-12-12 修订 · 复核〕upsert under the caller-given id — the package
   * installer registers (specs/packages R9) and, on an update, *replaces*
   * its servers (R12 状态机: 旧目录与旧 MCP 记录替换). Same validation as
   * `create`; an existing record is replaced wholesale, and `enabled` is
   * the caller's decision (the installer preserves the old value, R14).
   */
  async upsertWithId(serverId: string, body: CreateMcpServerBody): Promise<McpMutationResult> {
    this.rejectBuiltinTransport(body)
    if (!McpServerIdSchema.safeParse(serverId).success) {
      throw new McpServiceError('INVALID_BODY', `'${serverId}' is not a valid server id`, 'id')
    }
    if (this.builtins.has(serverId)) {
      throw new McpServiceError('INVALID_BODY', `'${serverId}' is a builtin server id`, 'id')
    }
    return this.persist(serverId, body)
  }

  private rejectBuiltinTransport(body: CreateMcpServerBody): void {
    if (body.transport === 'builtin') {
      throw new McpServiceError('INVALID_BODY', 'builtin servers are declared by the composition root, not created', 'transport')
    }
  }

  /** The shared write path: clamp, persist, apply, frame. */
  private async persist(id: string, body: CreateMcpServerBody): Promise<McpMutationResult> {
    const stored = this.validatedStored(
      {
        id,
        name: body.name,
        transport: body.transport,
        ...(body.command !== undefined ? { command: body.command } : {}),
        ...(body.args !== undefined ? { args: [...body.args] } : {}),
        ...(body.url !== undefined ? { url: body.url } : {}),
        ...(body.headers !== undefined ? { headers: { ...body.headers } } : {}),
        enabled: body.enabled ?? true,
      },
      body,
    )
    await this.store.set(itemKey(id), JsonValueSchema.parse(stored))
    await this.runtime.apply(id, this.launchConfigOf(stored), stored.enabled)
    const server = await this.render(stored)
    return { server, event: this.frames.emit(id, server.status) }
  }

  async update(serverId: string, body: UpdateMcpServerBody): Promise<McpMutationResult> {
    const builtin = this.builtins.definition(serverId)
    if (builtin !== undefined) return this.updateBuiltin(builtin, body)
    const existing = await this.load(serverId)
    if (existing === null) throw notFound(serverId)
    const merged: StoredMcpServer = {
      ...existing,
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
      ...(body.command !== undefined ? { command: body.command } : {}),
      ...(body.args !== undefined ? { args: [...body.args] } : {}),
      ...(body.url !== undefined ? { url: body.url } : {}),
      ...(body.headers !== undefined ? { headers: { ...body.headers } } : {}),
    }
    this.validatedStored(merged, body)
    await this.store.set(itemKey(serverId), JsonValueSchema.parse(merged))
    await this.runtime.apply(serverId, this.launchConfigOf(merged), merged.enabled)
    const server = await this.render(merged)
    return { server, event: this.frames.emit(serverId, server.status) }
  }

  /** R31: a builtin PATCH accepts only `enabled`; persists, applies, publishes. */
  private async updateBuiltin(definition: McpBuiltinDefinition, body: UpdateMcpServerBody): Promise<McpMutationResult> {
    const illegal = firstIllegalBuiltinField(body)
    if (illegal !== undefined) {
      throw new McpServiceError('INVALID_BODY', `${illegal} does not apply to builtin servers`, illegal)
    }
    const enabled = body.enabled ?? (await this.builtins.enabled(this.store, definition.id))
    if (body.enabled !== undefined) await this.builtins.setEnabled(this.store, definition.id, body.enabled)
    await this.runtime.apply(definition.id, { transport: 'builtin' }, enabled)
    const server = await this.renderBuiltin(definition)
    return { server, event: this.frames.emit(definition.id, server.status) }
  }

  async remove(serverId: string): Promise<{ event: Event }> {
    if (this.builtins.has(serverId)) {
      throw new McpServiceError('MCP_SERVER_BUILTIN', `builtin server '${serverId}' cannot be removed`)
    }
    const existing = await this.load(serverId)
    if (existing === null) throw notFound(serverId)
    this.dropProjection(serverId)
    await this.runtime.forget(serverId)
    await this.store.delete(itemKey(serverId))
    return { event: this.frames.emit(serverId, 'disconnected') }
  }

  async list(query?: McpPageQuery): Promise<McpServerList> {
    const limit = clampLimit(query?.limit)
    const keys = await this.store.list(MCP_SERVER_ITEM_PREFIX)
    let start = 0
    if (query?.cursor !== undefined && query.cursor !== '') {
      const index = keys.indexOf(itemKey(query.cursor))
      if (index >= 0) start = index + 1
    }
    const items: McpServer[] = []
    let nextCursor: string | null = null
    for (const key of keys.slice(start)) {
      const stored = await this.readStored(key)
      if (stored === null) continue
      if (items.length === limit) {
        nextCursor = items[items.length - 1]?.id ?? null
        break
      }
      items.push(await this.render(stored))
    }
    // R31: the builtins follow the user records; the cursor spans user ids only.
    for (const definition of this.builtins.all()) {
      items.push(await this.renderBuiltin(definition))
    }
    return { items, nextCursor }
  }

  // --- route helpers (R19/R20/R22/R29, R28 via `service-call.ts`) ------------

  /** R19: one-shot probe; always a `TestResult`, never a throw. */
  async test(serverId: string): Promise<TestResult> {
    if (this.builtins.has(serverId)) return { ok: true, latencyMs: 0 } // R31
    const stored = await this.load(serverId)
    if (stored === null) throw notFound(serverId)
    return this.runtime.probe(this.launchConfigOf(stored))
  }

  /**
   * Display name of a stored server, or `null` when unknown (card MCP 收尾):
   * the MCP callback glue uses it for the approval titles (R15/R16). Builtins
   * answer with their definition name (R31).
   */
  async name(serverId: string): Promise<string | null> {
    const builtin = this.builtins.definition(serverId)
    if (builtin !== undefined) return builtin.name
    const stored = await this.load(serverId)
    return stored?.name ?? null
  }

  /**
   * 〔2026-12-12 修订 · 复核〕the stored record itself (specs/packages R14):
   * the installer snapshots and restores it across an update, byte for byte.
   * `null` when the id is unknown or names a builtin (R31: not stored).
   */
  async storedOf(serverId: string): Promise<StoredMcpServer | null> {
    if (this.builtins.has(serverId)) return null
    return this.load(serverId)
  }

  /** R20: connect if needed, then the full tool list (original names + R22 `ui`). */
  async tools(serverId: string, query?: McpPageQuery): Promise<McpToolList> {
    await this.requireServer(serverId)
    await ensureConnected(this.runtime, serverId)
    const listings = await this.runtime.listTools(serverId)
    const items: McpTool[] = listings.map((listing) => toolItemOf(listing))
    const limit = clampLimit(query?.limit)
    let start = 0
    if (query?.cursor !== undefined && query.cursor !== '') {
      const index = items.findIndex((item) => item.name === query.cursor)
      if (index >= 0) start = index + 1
    }
    const page = items.slice(start, start + limit)
    const more = start + limit < items.length
    const last = page[page.length - 1]
    return { items: page, nextCursor: more && last !== undefined ? last.name : null }
  }

  /**
   * R29 (E24): read one App UI resource through the resident connection —
   * the R20 connect prologue first, then the port's `resources/read` with its
   * error codes mapped one-to-one; a non-App MIME or an over-2-MiB text is
   * `RESOURCE_UNSUPPORTED`. The HTML body passes verbatim (R26 injects only).
   */
  async readResource(serverId: string, uri: string): Promise<McpResourceReadResult> {
    await this.requireServer(serverId)
    await ensureConnected(this.runtime, serverId)
    const result = await this.runtime.readResource(serverId, uri)
    if (!result.ok) throwForPortError(result.error)
    if (result.mimeType !== MCP_APP_MIME) {
      throw new McpServiceError('RESOURCE_UNSUPPORTED', `resource '${uri}' is not ${MCP_APP_MIME} content`)
    }
    if (utf8Length(result.text) > MCP_RESOURCE_MAX_BYTES) {
      throw new McpServiceError('RESOURCE_UNSUPPORTED', `resource '${uri}' exceeds the 2 MiB text cap`)
    }
    return { uri: result.uri, mimeType: result.mimeType, text: result.text, meta: result.meta }
  }

  /**
   * One route-invoked `tools/call` (card R6.4 §5): without `sessionId`
   * exactly the 〔2026-12-03 补〕 route behaviour — connect if needed, require
   * the listed tool, run it, narrow the outcome; with one, the R28
   * App-forwarded flow (session permission verdict, `app_<n>` asks, the
   * approvalId retry). App-initiated calls produce no `tool.call.*` frames
   * and register no session owner (R28: sampling/elicitation fail closed).
   */
  callTool(serverId: string, tool: string, args: JsonValue, options?: McpToolCallOptions): Promise<McpToolCallOutcome> {
    return this.caller.call(serverId, tool, args, options)
  }

  /** The legacy promise shape, for callers that cannot surface a pending ask. */
  callToolUnchecked(serverId: string, tool: string, args: JsonValue, options?: { signal?: AbortSignal }): Promise<McpToolCallResult> {
    return this.caller.callUnchecked(serverId, tool, args, options)
  }

  /** R28: answers a registered App ask (no session events; see the caller). */
  resolveAppApproval(approvalId: string, decision: 'allow-once' | 'deny'): Promise<{ approvalId: string; decision: 'allow-once' | 'deny' }> {
    return this.caller.resolveAppApproval(approvalId, decision)
  }

  /** Boot recovery: reconnect every persisted enabled server, then the builtins (R8/R31). */
  async restore(): Promise<void> {
    const keys = await this.store.list(MCP_SERVER_ITEM_PREFIX)
    for (const key of keys) {
      const stored = await this.readStored(key)
      if (stored === null) continue
      await this.runtime.apply(stored.id, this.launchConfigOf(stored), stored.enabled)
    }
    for (const definition of this.builtins.all()) {
      await this.runtime.apply(definition.id, { transport: 'builtin' }, await this.builtins.enabled(this.store, definition.id))
    }
  }

  // --- internals ------------------------------------------------------------

  /**
   * R36: the record's launch configuration. A filesystem server that names no
   * directory gets the host's default one — the host is asked only then, so
   * the directory is created only when a server really needs it.
   */
  private launchConfigOf(stored: StoredMcpServer): McpConnectionConfig {
    const node = this.nodeExecutable?.()
    const provider = this.filesystemDefaultDirectory
    if (provider === undefined || !needsFilesystemDirectory(stored.command, stored.args ?? [])) {
      return configOf(stored, null, node)
    }
    return configOf(stored, provider(), node)
  }

  /** R20/R29 existence guard: a stored record or a declared builtin. */
  private async requireServer(serverId: string): Promise<void> {
    if (this.builtins.has(serverId)) return
    if ((await this.load(serverId)) !== null) return
    throw notFound(serverId)
  }

  /** Connection transitions and tool changes arrive through the runtime. */
  private async handleToolsChanged(serverId: string, listings: McpToolListing[]): Promise<void> {
    const status = await this.runtime.status(serverId)
    if (status.state !== 'connected') {
      this.dropProjection(serverId)
      return
    }
    this.dropProjection(serverId)
    // R11 〔2026-12-10 修订〕: builtin tools are workspace-confined (R32), so
    // their projected capability scope is `workspace`; user servers stay `outside`.
    // 〔2026-12-12 修订 · 卡 R9.9〕 a builtin's `reachesOutside` makes that per call.
    const projected = projectMcpTools(serverId, listings, this.runtime, this.builtins.has(serverId) ? 'workspace' : 'outside', (tool, args) => this.builtins.reachesOutside(serverId, tool, args))
    const names: string[] = []
    for (const entry of projected) {
      try {
        this.registry.register(entry.tool)
        names.push(entry.name)
      } catch {
        // A name conflict leaves the previous entry untouched (S-02 E2).
      }
    }
    this.projectedByServer.set(serverId, names)
  }

  private dropProjection(serverId: string): void {
    const names = this.projectedByServer.get(serverId)
    if (names === undefined) return
    for (const name of names) this.registry.unregister(name)
    this.projectedByServer.delete(serverId)
  }

  private async nextId(): Promise<string> {
    const raw = await this.store.get(MCP_SERVER_SEQ_KEY)
    const seq = typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw + 1 : 1
    await this.store.set(MCP_SERVER_SEQ_KEY, seq)
    return `m-${seq}`
  }

  private async load(serverId: string): Promise<StoredMcpServer | null> {
    return this.readStored(itemKey(serverId))
  }

  private async readStored(key: string): Promise<StoredMcpServer | null> {
    const raw = await this.store.get(key)
    if (raw === null) return null
    const parsed = StoredMcpServerSchema.safeParse(raw)
    return parsed.success ? parsed.data : null
  }

  /** R18 cross-field validation; returns a clamped stored record. */
  private validatedStored(
    candidate: StoredMcpServer,
    present: { readonly [field: string]: unknown },
  ): StoredMcpServer {
    const fail = (path: string, message: string): never => {
      throw new McpServiceError('INVALID_BODY', message, path)
    }
    const has = (field: string): boolean => present[field] !== undefined
    if (candidate.transport === 'stdio') {
      if (candidate.command === undefined || candidate.command === '') {
        fail('command', 'stdio servers require a command')
      }
      if (has('url')) fail('url', 'url only applies to http/sse servers')
      if (has('headers')) fail('headers', 'headers only apply to http/sse servers')
    } else {
      if (candidate.url === undefined || !isHttpUrl(candidate.url)) {
        fail('url', 'http/sse servers require a valid http(s) url')
      }
      if (has('command')) fail('command', 'command only applies to stdio servers')
      if (has('args')) fail('args', 'args only apply to stdio servers')
    }
    if (candidate.headers !== undefined) {
      for (const key of Object.keys(candidate.headers)) {
        if (key === '') fail('headers', 'header keys must not be empty')
      }
    }
    return candidate
  }

  /** Live resource view: stored fields plus the runtime's current state. */
  private async render(stored: StoredMcpServer): Promise<McpServer> {
    const status: McpStatus = await this.runtime.status(stored.id)
    return {
      ...stored,
      status: status.state,
      ...(status.detail !== undefined ? { lastError: status.detail } : {}),
    }
  }

  /** The live `McpServer` resource of a builtin (R31: transport 'builtin'). */
  private async renderBuiltin(definition: McpBuiltinDefinition): Promise<McpServer> {
    const status = await this.runtime.status(definition.id)
    return builtinServerRecord(definition, await this.builtins.enabled(this.store, definition.id), status)
  }
}

function notFound(serverId: string): McpServiceError {
  return new McpServiceError('MCP_SERVER_NOT_FOUND', `server '${serverId}' does not exist`)
}
