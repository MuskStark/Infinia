import { McpHandlerError } from '@infinia/v2-adapters'
import type { McpClientAdapter } from '@infinia/v2-adapters'
import { McpElicitationService, McpSamplingService, SAMPLING_RPC_ERROR_CODE } from '@infinia/v2-agent'
import type {
  McpCallbackContext,
  McpCallOwner,
  McpRuntimePort,
  McpSessionCallbackSeam,
  NegotiateContext,
  ResolveChat,
} from '@infinia/v2-agent'
import type { Clock, Event, Logger } from '@infinia/v2-protocol'

/**
 * MCP callback glue (S-07 R13–R16, card MCP 收尾): registers the
 * `sampling/createMessage` and `elicitation/create` request handlers on the
 * client adapter and maps every incoming request onto the session turn its
 * in-flight `tools/call` belongs to. The projection's execute closure names
 * that owner (`McpCallOwner`) on `callTool`; the runtime wrapper below stores
 * it per serverId, and the request handlers rebuild the full
 * `McpCallbackContext` from the owning session's seam (broker, model, sandbox,
 * negotiation ids/signal/emit). Calls with no owner — the HTTP tools/call
 * route — stay unattributed: elicitation answers `cancel` directly, sampling
 * is refused (R16/R15, fail-closed). Frames the two services produce are
 * appended and published through the session log pipeline the composition
 * root supplies (never published here).
 */

export interface McpCallbackWiring {
  adapter: McpClientAdapter
  clock: Clock
  logger?: Logger | undefined
  /** Model resolution for sampling (R13): the providers' resolveChat seam. */
  resolveChat: ResolveChat
  /** Display name of a server for the approval titles; null falls back to the id. */
  serverName(serverId: string): Promise<string | null>
  /**
   * The append → publish pipeline (card 快照接线) the produced
   * `approval.*` / `notification.created` frames ride; the log assigns `seq`.
   */
  publishFrame(frame: Event): Promise<void>
}

export interface McpCallbackHandle {
  /** The `McpRuntimePort` the MCP server service and its projections see. */
  runtime: McpRuntimePort
  /** Session seam sink; wire as `SessionServiceOptions.onSessionRuntime`. */
  onSessionRuntime(seam: McpSessionCallbackSeam): void
  /** Registers the two request handlers on the adapter (idempotent once). */
  attach(): void
}

export function createMcpCallbacks(wiring: McpCallbackWiring): McpCallbackHandle {
  const seams = new Map<string, McpSessionCallbackSeam>()
  /** serverId → the current in-flight call's owner (card MCP 收尾). */
  const owners = new Map<string, McpCallOwner>()
  /**
   * serverId → the tail of that server's queue of owned calls. The owner is
   * kept per server, so two owned calls on one server would overwrite each
   * other and a sampling or elicitation request would be attributed to the
   * wrong session; owned calls on one server therefore run one at a time.
   */
  const ownedQueues = new Map<string, Promise<unknown>>()

  const sampling = new McpSamplingService({
    resolveChat: wiring.resolveChat,
    clock: wiring.clock,
    ...(wiring.logger !== undefined ? { logger: wiring.logger } : {}),
  })
  const elicitation = new McpElicitationService({
    clock: wiring.clock,
    ...(wiring.logger !== undefined ? { logger: wiring.logger } : {}),
  })

  const runtime: McpRuntimePort = {
    apply: (serverId, config, enabled) => wiring.adapter.apply(serverId, config, enabled),
    forget: (serverId) => wiring.adapter.forget(serverId),
    connect: (serverId, options) => wiring.adapter.connect(serverId, options),
    disconnect: (serverId) => wiring.adapter.disconnect(serverId),
    listTools: (serverId) => wiring.adapter.listTools(serverId),
    status: (serverId) => wiring.adapter.status(serverId),
    probe: (config) => wiring.adapter.probe(config),
    onConnectionState: (listener) => wiring.adapter.onConnectionState(listener),
    onToolsChanged: (listener) => wiring.adapter.onToolsChanged(listener),
    // Card R6.4 §2: the App resource read (R29) rides the runtime wrapper too.
    readResource: (serverId, uri, options) => wiring.adapter.readResource(serverId, uri, options),
    callTool: async (serverId, tool, args, options) => {
      const owner = options?.owner
      if (owner === undefined) return wiring.adapter.callTool(serverId, tool, args, options)
      const previous = ownedQueues.get(serverId) ?? Promise.resolve()
      const run = previous.catch(() => undefined).then(async () => {
        owners.set(serverId, owner)
        try {
          return await wiring.adapter.callTool(serverId, tool, args, options)
        } finally {
          if (owners.get(serverId) === owner) owners.delete(serverId)
        }
      })
      ownedQueues.set(serverId, run)
      void run.catch(() => undefined).then(() => {
        if (ownedQueues.get(serverId) === run) ownedQueues.delete(serverId)
      })
      return run
    },
  }

  /**
   * Rebuilds the callback context of the current call on `serverId`, or null
   * when the request cannot be attributed (no owner registered — the route
   * path — or the owning session is gone). `emitted` collects the frames the
   * broker publishes live so the caller never appends them twice.
   */
  async function contextFor(serverId: string, emitted: Set<Event>): Promise<McpCallbackContext | null> {
    const owner = owners.get(serverId)
    if (owner === undefined) return null
    const seam = seams.get(owner.sessionId)
    if (seam === undefined) return null
    const signal = seam.turnSignal() ?? undefined
    const negotiation: NegotiateContext = {
      sessionId: owner.sessionId,
      turnId: owner.turnId,
      workspaceRoot: seam.workspaceRoot(),
      // The log assigns the real seq at append; the placeholder is dropped.
      nextSeq: () => 0,
      emit: (event) => {
        emitted.add(event)
        void wiring.publishFrame(event)
      },
      ...(signal === undefined ? {} : { signal }),
    }
    return {
      serverId,
      serverName: (await wiring.serverName(serverId)) ?? serverId,
      sessionModel: seam.model(),
      sandbox: seam.sandbox(),
      broker: seam.broker,
      negotiation,
    }
  }

  /** Appends the frames `emit` did not already publish (service extras, R14). */
  async function publishUnemitted(events: readonly Event[], emitted: Set<Event>): Promise<void> {
    for (const event of events) {
      if (emitted.has(event)) continue
      await wiring.publishFrame(event)
    }
  }

  function attach(): void {
    wiring.adapter.setRequestHandler('sampling/createMessage', async (serverId, params) => {
      const emitted = new Set<Event>()
      const ctx = await contextFor(serverId, emitted)
      // Unattributed sampling is refused without any approval frame (R15).
      if (ctx === null) throw new McpHandlerError(SAMPLING_RPC_ERROR_CODE, 'sampling denied')
      const outcome = await sampling.handle(params, ctx)
      await publishUnemitted(outcome.events, emitted)
      if (!outcome.ok) throw new McpHandlerError(outcome.error.code, outcome.error.message)
      return outcome.result as unknown as Record<string, unknown>
    })
    wiring.adapter.setRequestHandler('elicitation/create', async (serverId, params) => {
      const emitted = new Set<Event>()
      const ctx = await contextFor(serverId, emitted)
      // Unattributed elicitation cancels directly (R16, fail-closed).
      if (ctx === null) return { action: 'cancel' }
      const outcome = await elicitation.handle(params, ctx)
      await publishUnemitted(outcome.events, emitted)
      if (!outcome.ok) throw new McpHandlerError(outcome.error.code, outcome.error.message)
      return outcome.result as unknown as Record<string, unknown>
    })
  }

  return {
    runtime,
    attach,
    onSessionRuntime: (seam) => {
      seams.set(seam.sessionId, seam)
    },
  }
}
