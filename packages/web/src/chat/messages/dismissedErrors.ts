// Card W-C (specs/web R160 · E283): the per-session in-memory store of
// dismissed turn errors. R160's 决策 — the set lives in the web view layer's
// memory only: keyed by session id, holding turn ids, cleared by a page
// refresh by construction (module state), never persisted, never in the
// protocol, never sent as a frame. A turn's later appearances re-show the
// card until then — only this set hides it. The subscription pattern follows
// the house store of `sidebar/projects.ts` (`noProjectGateStore`) via
// `useSyncExternalStore`, with per-session listeners: a dismissal in one
// session never notifies another session's mounted cards.
import { useSyncExternalStore } from 'react'

/** sessionId → the turn ids whose error cards the user closed. */
const dismissed = new Map<string, Set<string>>()
/** Per-session listener sets; a change notifies only its own session. */
const listeners = new Map<string, Set<() => void>>()

function notifySession(sessionId: string): void {
  const sessionListeners = listeners.get(sessionId)
  if (sessionListeners === undefined) return
  for (const listener of sessionListeners) listener()
}

/**
 * R160: the user closed a failed turn's error card. Empty ids are a no-op —
 * MessageList's `sessionId` defaults to `''` exactly like its decision
 * callbacks, and a frame without a turn id has nothing to key on.
 */
export function dismissTurnError(sessionId: string, turnId: string): void {
  if (sessionId === '' || turnId === '') return
  let turns = dismissed.get(sessionId)
  if (turns === undefined) {
    turns = new Set()
    dismissed.set(sessionId, turns)
  }
  if (turns.has(turnId)) return
  turns.add(turnId)
  notifySession(sessionId)
}

export function isTurnErrorDismissed(sessionId: string, turnId: string): boolean {
  if (sessionId === '' || turnId === '') return false
  return dismissed.get(sessionId)?.has(turnId) ?? false
}

/** Subscribe to one session's dismissals; returns the unsubscriber. */
export function subscribe(sessionId: string, listener: () => void): () => void {
  let sessionListeners = listeners.get(sessionId)
  if (sessionListeners === undefined) {
    sessionListeners = new Set()
    listeners.set(sessionId, sessionListeners)
  }
  sessionListeners.add(listener)
  return () => {
    sessionListeners?.delete(listener)
  }
}

/** Test isolation: clears the set between tests (= the refresh story, E283 ③). */
export function resetForTests(): void {
  dismissed.clear()
  for (const sessionListeners of listeners.values()) {
    for (const listener of sessionListeners) listener()
  }
}

/** The ErrorBlock seam: the store is read INSIDE the card, so MessageList
 * gains nothing but the two ids it already owns (card W-C's preference). */
export function useTurnErrorDismissed(sessionId: string, turnId: string): boolean {
  return useSyncExternalStore(
    (listener) => subscribe(sessionId, listener),
    () => isTurnErrorDismissed(sessionId, turnId),
  )
}
