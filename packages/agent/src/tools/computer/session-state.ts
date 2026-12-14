import type { ComputerPort, Logger } from '@infinia/v2-protocol'

/**
 * App-session bookkeeping of the computer tool (specs/computer/SPEC.md
 * R7/R14): per Infinia session, the control context of each app — the
 * upstream session id and the newest observation's snapshot. Every element or
 * coordinate reference acts on that snapshot; a fresh observation replaces it
 * (R7). On every call, sessions of OTHER Infinia sessions idle for 30 minutes
 * are stopped and dropped; failures only log (R14).
 */

/** R14: an app session of another conversation idle longer than this is dropped. */
export const IDLE_SESSION_TTL_MS = 30 * 60_000

/** One app's control context inside one Infinia session. */
export interface ComputerSessionEntry {
  /** The upstream app session to act and observe through. */
  sessionId: string
  /** The snapshot the port acts against — always the newest observation. */
  snapshotId: string
  /** Whether that observation carried a tree (element references need one). */
  hasTree: boolean
  /** The resolved port app id (map key within the session). */
  appId: string
  lastUsedAt: number
}

export class ComputerSessionMap {
  private readonly bySession = new Map<string, Map<string, ComputerSessionEntry>>()

  /** The entry for one app in one Infinia session, or undefined. */
  get(sessionId: string, appId: string): ComputerSessionEntry | undefined {
    return this.bySession.get(sessionId)?.get(appId)
  }

  /** Stores (or replaces) the entry after an observation. */
  set(sessionId: string, entry: ComputerSessionEntry): void {
    const entries = this.bySession.get(sessionId) ?? new Map<string, ComputerSessionEntry>()
    entries.set(entry.appId, entry)
    this.bySession.set(sessionId, entries)
  }

  /** Drops the entry (release, or the cleanup's stop outcome). */
  drop(sessionId: string, appId: string): void {
    const entries = this.bySession.get(sessionId)
    if (entries === undefined) return
    entries.delete(appId)
    if (entries.size === 0) this.bySession.delete(sessionId)
  }

  /**
   * R14: stops and drops every entry of the OTHER Infinia sessions whose
   * `lastUsedAt` is older than the TTL. One failed stop only logs — the entry
   * is dropped either way, so the next use starts fresh.
   */
  async cleanup(currentSessionId: string, port: ComputerPort, now: number, signal: AbortSignal, log: Logger): Promise<void> {
    for (const [sessionId, entries] of this.bySession) {
      if (sessionId === currentSessionId) continue
      for (const entry of [...entries.values()]) {
        if (now - entry.lastUsedAt <= IDLE_SESSION_TTL_MS) continue
        this.drop(sessionId, entry.appId)
        try {
          await port.stop(entry.sessionId, signal)
        } catch (error) {
          log.warn(`computer: failed to stop the idle app session ${entry.sessionId}`, {
            error: error instanceof Error ? error.message : String(error),
          })
        }
      }
    }
  }
}
