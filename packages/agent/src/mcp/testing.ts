import { FakeClock, FakeStorePort, type Event, type McpReadResourceResult, type McpStatus, type McpToolResult, type TestResult } from '@infinia/v2-protocol'

import { ToolRegistry } from '../tools/index.js'
import { McpServerService } from './service.js'
import type { McpConnectionConfig, McpRuntimePort, McpToolListing } from './types.js'

/**
 * Shared test harness of the MCP directory service tests (card R2.4): a
 * drivable `McpRuntimePort` fake plus the service assembly the route tests
 * use. Lives beside the tests it serves; not part of the public API.
 */

export class FakeRuntime implements McpRuntimePort {
  readonly applied: Array<{ serverId: string; config: McpConnectionConfig; enabled: boolean }> = []
  readonly forgotten: string[] = []
  readonly connects: Array<{ serverId: string; failWith?: string }> = []
  readonly calls: Array<{ serverId: string; tool: string; args: unknown; options: unknown }> = []
  private readonly states = new Map<string, McpStatus>()
  private readonly tools = new Map<string, McpToolListing[]>()
  private stateListener: ((serverId: string, status: McpStatus) => void) | undefined
  private toolsListener: ((serverId: string, tools: McpToolListing[]) => void) | undefined
  connectFailWith: string | undefined
  private callResults: McpToolResult[] = []
  readonly reads: Array<{ serverId: string; uri: string; options: unknown }> = []
  private readResults: McpReadResourceResult[] = []

  /** Queues the callTool outcomes served in order (default: `{done:true}`). */
  enqueueCallResults(...results: McpToolResult[]): void {
    this.callResults.push(...results)
  }

  /** Queues the readResource outcomes served in order (R29). */
  enqueueReadResults(...results: McpReadResourceResult[]): void {
    this.readResults.push(...results)
  }

  emitState(serverId: string, status: McpStatus): void {
    const previous = this.states.get(serverId)
    if (previous !== undefined && JSON.stringify(previous) === JSON.stringify(status)) {
      return // mirror the adapter: only real transitions notify
    }
    this.states.set(serverId, status)
    this.stateListener?.(serverId, status)
  }

  emitTools(serverId: string, tools: McpToolListing[]): void {
    this.tools.set(serverId, tools)
    this.toolsListener?.(serverId, tools)
  }

  setTools(serverId: string, tools: McpToolListing[]): void {
    this.tools.set(serverId, tools)
  }

  async apply(serverId: string, config: McpConnectionConfig, enabled: boolean): Promise<void> {
    this.applied.push({ serverId, config, enabled })
    if (enabled) this.emitState(serverId, { state: 'connecting' })
    else this.emitState(serverId, { state: 'disconnected' })
  }

  async forget(serverId: string): Promise<void> {
    this.forgotten.push(serverId)
    this.emitState(serverId, { state: 'disconnected' })
  }

  async connect(serverId: string): Promise<void> {
    this.connects.push({
      serverId,
      ...(this.connectFailWith === undefined ? {} : { failWith: this.connectFailWith }),
    })
    if (this.connectFailWith !== undefined) throw new Error(this.connectFailWith)
    this.emitState(serverId, { state: 'connected' })
  }

  async disconnect(): Promise<void> {}

  async listTools(serverId: string): Promise<McpToolListing[]> {
    return this.tools.get(serverId) ?? []
  }

  async callTool(
    serverId: string,
    tool: string,
    args: unknown,
    options?: unknown,
  ): Promise<McpToolResult> {
    this.calls.push({ serverId, tool, args, options })
    const next = this.callResults.shift()
    if (next !== undefined) return next
    return { ok: true, output: { done: true } }
  }

  async readResource(serverId: string, uri: string, options?: { signal?: AbortSignal }): Promise<McpReadResourceResult> {
    this.reads.push({ serverId, uri, options: options ?? null })
    const next = this.readResults.shift()
    if (next !== undefined) return next
    return { ok: false, error: { code: 'RESOURCE_NOT_FOUND', message: 'no resources modeled' } }
  }

  async status(serverId: string): Promise<McpStatus> {
    return this.states.get(serverId) ?? { state: 'disconnected' }
  }

  async probe(config: McpConnectionConfig): Promise<TestResult> {
    return config.url === 'http://127.0.0.1:9/mcp'
      ? { ok: false, error: { code: 'UPSTREAM_MCP_FAILED', message: 'unreachable' } }
      : { ok: true, latencyMs: 4 }
  }

  onConnectionState(listener: (serverId: string, status: McpStatus) => void): void {
    this.stateListener = listener
  }

  onToolsChanged(listener: (serverId: string, tools: McpToolListing[]) => void): void {
    this.toolsListener = listener
  }
}

export const ECHO_TOOLS: McpToolListing[] = [
  { name: 'echo', description: 'Echo', inputSchema: { type: 'object', properties: {} } },
  {
    name: 'lookup',
    description: 'Lookup',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
]

/** Builds one listing with overrides (R22/R33 tests). */
export function listing(name: string, overrides: Partial<McpToolListing> = {}): McpToolListing {
  return {
    name,
    description: `${name} description`,
    inputSchema: { type: 'object', properties: {} },
    ...overrides,
  }
}

export interface SetupResult {
  service: McpServerService
  runtime: FakeRuntime
  registry: ToolRegistry
  store: FakeStorePort
  published: string[]
}

/** Narrows an Event to the `mcp.server.updated` payload (test helper). */
export function frameOf(event: Event): { serverId: string; status: string } {
  if (event.type !== 'mcp.server.updated') throw new Error(`unexpected frame ${event.type}`)
  return event.payload
}

/** Lets the async projection listener settle before asserting. */
export async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

/** Assembles the service over the fake runtime, capturing published frames. */
export function setupService(
  options: {
    builtins?: Array<{ id: string; name: string }>
    /** R36 (card R9.8): the host's default directory for a filesystem server that names none. */
    filesystemDefaultDirectory?: () => string | null
  } = {},
): SetupResult {
  const runtime = new FakeRuntime()
  const registry = new ToolRegistry()
  const store = new FakeStorePort()
  const published: string[] = []
  const service = new McpServerService({
    store,
    clock: new FakeClock(0),
    registry,
    runtime,
    ...(options.builtins !== undefined ? { builtins: options.builtins } : {}),
    ...(options.filesystemDefaultDirectory !== undefined
      ? { filesystemDefaultDirectory: options.filesystemDefaultDirectory }
      : {}),
    publish: (event) => {
      if (event.type === 'mcp.server.updated') {
        published.push(`${event.type}:${event.payload.serverId}:${event.payload.status}`)
      }
    },
  })
  return { service, runtime, registry, store, published }
}
