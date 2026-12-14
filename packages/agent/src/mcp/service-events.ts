import type { Clock, Event } from '@infinia/v2-protocol'

/**
 * Global-frame emitter of the directory service (F1.6): the
 * `mcp.server.updated` envelope with the producing service's own monotonic
 * `seq` — moved verbatim out of `service.ts` for its 500-line budget
 * 〔2026-12-12 修订 · 复核〕.
 */
export class StateFrameEmitter {
  private readonly clock: Clock
  private readonly publish: ((event: Event) => void) | undefined
  private seq = 0

  constructor(clock: Clock, publish: ((event: Event) => void) | undefined) {
    this.clock = clock
    this.publish = publish
  }

  /** Builds, publishes and returns one `mcp.server.updated` frame. */
  emit(serverId: string, status: string): Event {
    this.seq += 1
    const event: Event = {
      seq: this.seq,
      ts: new Date(this.clock.now()).toISOString(),
      sessionId: '',
      turnId: null,
      type: 'mcp.server.updated',
      payload: { serverId, status },
    }
    this.publish?.(event)
    return event
  }
}
