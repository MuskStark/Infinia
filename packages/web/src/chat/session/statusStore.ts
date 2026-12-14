// Shared per-session status store (card F2.1). The session list bar's
// `statusOf` needs the live status of every session — including ones whose
// message stream nobody is subscribed to — so all sessions share one
// id-keyed store instead of each consumer folding its own copy. Writers are
// the sessions-list query (the protocol Session carries the server-side
// status) and the event stream (whose folded SessionView status is newer);
// see ingestEvent in viewStore.ts.
import { useSyncExternalStore } from 'react'
import type { Session } from '@infinia/v2-protocol'

import type { SessionRuntimeStatus } from '../../sidebar/SessionSidebar.js'

export interface SessionStatusStore {
  /** True once any writer has recorded a status for the id. */
  has(sessionId: string): boolean
  /** Live status of the session; `idle` until a writer says otherwise. */
  get(sessionId: string): SessionRuntimeStatus
  /** Records a status; listeners are notified only on an actual change. */
  set(sessionId: string, status: SessionRuntimeStatus): void
  /** Notification subscription for useSyncExternalStore. */
  subscribe(listener: () => void): () => void
  /** Bumped on every notifying change; the reactive snapshot. */
  version(): number
  /** Test isolation: drops every recorded status. */
  reset(): void
}

export function createSessionStatusStore(): SessionStatusStore {
  const statuses = new Map<string, SessionRuntimeStatus>()
  const listeners = new Set<() => void>()
  let currentVersion = 0
  return {
    has: (sessionId) => statuses.has(sessionId),
    get: (sessionId) => statuses.get(sessionId) ?? 'idle',
    set: (sessionId, status) => {
      if (statuses.get(sessionId) === status) return
      statuses.set(sessionId, status)
      currentVersion += 1
      for (const listener of listeners) listener()
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    version: () => currentVersion,
    reset: () => {
      statuses.clear()
      currentVersion += 1
      for (const listener of listeners) listener()
    },
  }
}

/** The app-wide store; tests start from a clean slate with reset(). */
export const sessionStatusStore: SessionStatusStore = createSessionStatusStore()

/** Copies the server-side status of a fetched session list into the store. */
export function syncStatusesFromSessions(sessions: readonly Session[]): void {
  for (const session of sessions) sessionStatusStore.set(session.id, session.status)
}

/**
 * Live status lookup for the session list bar. Subscribes to the whole
 * store so any session's change re-renders the caller; the returned
 * function stays referentially stable across renders.
 */
export function useSessionStatusLookup(): (sessionId: string) => SessionRuntimeStatus {
  useSyncExternalStore(sessionStatusStore.subscribe, sessionStatusStore.version)
  return sessionStatusStore.get
}
