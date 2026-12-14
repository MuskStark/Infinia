import type { SessionLogService } from '@infinia/v2-agent'
import type { Event } from '@infinia/v2-protocol'
import type { EventReplay, InMemoryEventBus } from '@infinia/v2-server'

/**
 * Log-backed replay for `Last-Event-ID` (plan §3.3, wiring card). One
 * session's history comes from the session log, so reconnects survive
 * restarts; an unknown (or deleted) session replays as empty history rather
 * than an error, matching the pre-wiring bus behaviour. `StorePort` cannot
 * enumerate sessions, so the cross-session stream (`sessionId === null`)
 * replays the bus's in-memory log — a bounded ring buffer (specs/http R46
 * 补); whether that log had to evict newer events is reported by
 * `replayTruncated` in `compose/server-bridge.ts`.
 */
export function createLogReplay(logs: SessionLogService, bus: InMemoryEventBus): EventReplay {
  return async (sessionId: string | null, afterSeq: number): Promise<readonly Event[]> => {
    if (sessionId === null) return bus.replay(null, afterSeq)
    try {
      return await logs.replay(sessionId, afterSeq)
    } catch (error) {
      if (isSessionNotFound(error)) return []
      throw error
    }
  }
}

function isSessionNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'SESSION_NOT_FOUND'
  )
}
