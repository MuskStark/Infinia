import type { Action, ActionResult, AppInfo, AppSession, AppSessionInput, CallOptions, Capabilities, ClosedEvent, ObserveInput, OpenAppSessionInput, PermissionRequest, PermissionStatus, Snapshot, StopAppSessionResult } from '@cherrystudio/computer-use'
import type { Logger } from '@infinia/v2-protocol'

/**
 * The slice of the upstream `ComputerUseClient` (SDK `ComputerUse.start()`)
 * this adapter uses, typed with the SDK's own exported types. Declared
 * structurally so tests inject doubles and the real client satisfies it
 * without casts.
 */
export interface ComputerRuntimeClient {
  getCapabilities(options?: CallOptions): Promise<Capabilities>
  getPermissionStatus(options?: CallOptions): Promise<PermissionStatus>
  requestPermissions(input: PermissionRequest, options?: CallOptions): Promise<PermissionStatus>
  listApps(options?: CallOptions): Promise<AppInfo[]>
  openAppSession(input: OpenAppSessionInput, options?: CallOptions): Promise<AppSession>
  getAppState(input: ObserveStateInput, options?: CallOptions): Promise<Snapshot>
  act(input: Action, options?: CallOptions): Promise<ActionResult>
  stopAppSession(input: AppSessionInput, options?: CallOptions): Promise<StopAppSessionResult>
  onClosed(listener: (event: ClosedEvent) => void): () => void
  close(): Promise<void>
}

/**
 * The SDK's `ObserveInput` plus the tree flag: the wire carries `includeAX`
 * but the published type omits it, and a screenshot-only observation needs
 * it. `ObserveStateInput` is assignable to `ObserveInput`, so the real
 * client still satisfies `ComputerRuntimeClient`.
 */
export interface ObserveStateInput extends ObserveInput {
  includeAX?: boolean
}

export interface LazyRuntimeDeps {
  /** Starts the SDK client; the default wiring passes `ComputerUse.start()`. */
  startClient: () => Promise<ComputerRuntimeClient>
  logger: Logger
}

/**
 * Owns the SDK client (specs/computer, 概念「运行时」): the backend starts it
 * lazily — the first call that needs it starts it, later calls share it,
 * concurrent first calls share one start. When the client reports itself
 * closed (`onClosed`) the next call starts a fresh one; `close()` is
 * idempotent and also reclaims an in-flight start.
 */
export class LazyRuntime {
  private client: ComputerRuntimeClient | undefined
  private starting: Promise<ComputerRuntimeClient> | undefined
  private unsubscribe: (() => void) | undefined

  constructor(private readonly deps: LazyRuntimeDeps) {}

  /** The shared client, starting it on first use. */
  acquire(): Promise<ComputerRuntimeClient> {
    const client = this.client
    if (client !== undefined) return Promise.resolve(client)
    const starting = this.starting
    if (starting !== undefined) return starting
    const attempt = this.deps.startClient()
    this.starting = attempt
    void attempt.then(
      (started) => {
        // A close() that raced the start has claimed this attempt and will
        // close the client itself; its awaiters still see it resolve.
        if (this.starting !== attempt) return
        this.starting = undefined
        this.client = started
        this.unsubscribe = started.onClosed((event) => {
          if (this.client !== started) return
          this.client = undefined
          this.unsubscribe?.()
          this.unsubscribe = undefined
          this.deps.logger.warn('computer runtime closed', { cleanup: event.cleanup })
        })
      },
      () => {
        // Awaiters of `attempt` see the failure; the next acquire retries.
        if (this.starting === attempt) this.starting = undefined
      },
    )
    return attempt
  }

  /** Idempotent: closes the started client and waits out an in-flight start. */
  async close(): Promise<void> {
    const starting = this.starting
    const client = this.client
    this.starting = undefined
    this.client = undefined
    this.unsubscribe?.()
    this.unsubscribe = undefined
    if (starting !== undefined) {
      const started = await starting.catch(() => undefined)
      if (started !== undefined && started !== client) await started.close().catch(() => undefined)
      return
    }
    await client?.close().catch(() => undefined)
  }
}
