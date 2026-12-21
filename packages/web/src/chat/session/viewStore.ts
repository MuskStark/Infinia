// SessionView store (card F2.1, frontend plan §2.3): one EventLog per
// session id, folded through the client's reducer into the SessionView that
// components read. The hook exposes the fold with useSyncExternalStore; the
// registry routes every incoming event to its session's store and mirrors
// the resulting status into the shared status store (statusStore.ts).
import { useCallback, useSyncExternalStore } from 'react'
import { EventLog, initialView, reduce, type Event, type SessionView } from '@infinia/v2-client'

import { sessionStatusStore } from './statusStore.js'

export interface SessionViewStore {
  /** Accepts an event; duplicates (same seq) are dropped by the log. */
  push(event: Event): void
  /**
   * Accepts a batch (the history replay): every frame folds, the listeners
   * hear it once.
   */
  pushMany(events: readonly Event[]): void
  subscribe(listener: () => void): () => void
  /** The live listener set (hydration notifications reuse it). */
  listeners(): Set<() => void>
  /** Current fold; identity is stable until an accepted event changes it. */
  getView(): SessionView
  /** True once any event has been accepted (hydration guard, R24). */
  hasEvents(): boolean
  /**
   * Drops the log and the fold in place; subscriptions stay attached, so a
   * mounted reader still hears the events folded after the reset.
   */
  reset(): void
}

export function createSessionViewStore(): SessionViewStore {
  let view: SessionView = initialView
  const listeners = new Set<() => void>()
  const log = new EventLog()
  // History hydration (specs/web R24) merges the per-session replay with the
  // app-wide live pump, so frames can arrive out of seq order (a live frame
  // while the replay is still delivering older ones). The EventLog keeps the
  // canonical seq order; the fold follows it: an event extending the tail
  // folds incrementally (the common live path, unchanged), anything landing
  // before the tail re-folds the whole log so the view always converges to
  // the seq-ordered fold.
  let extendsTail = false
  // A batched push (`pushMany`, the history replay) folds every frame but
  // tells the listeners once: each notification is a synchronous React render
  // of the page, so one per frame froze the UI for the whole replay. Inside a
  // batch an out-of-order frame defers one full re-fold to the end instead of
  // re-folding per frame.
  let depth = 0
  let refoldPending = false
  const refoldAll = (): void => {
    let next: SessionView = initialView
    for (const event of log.all()) {
      try {
        next = reduce(next, event)
      } catch (error) {
        console.error('[session-view] fold failed; frame skipped', event.seq, event.type, error)
      }
    }
    view = next
  }
  const fold = (event: Event): void => {
    // Card U16 (specs/web R108): an event whose fold throws must never escape
    // `push` — the pump would die on the exception and the session would
    // freeze mid-turn. Keep the previous view for the bad frame, report it,
    // and keep folding the following events.
    try {
      if (extendsTail) view = reduce(view, event)
      else if (depth === 0) refoldAll()
      else refoldPending = true
    } catch (error) {
      console.error('[session-view] fold failed; keeping previous view', event.seq, event.type, error)
    }
  }
  log.subscribe((event) => {
    fold(event)
    if (depth === 0) for (const listener of listeners) listener()
  })
  const foldBatch = (events: readonly Event[]): void => {
    depth += 1
    try {
      for (const event of events) {
        const tail = log.lastSeq()
        extendsTail = tail === null || event.seq > tail
        log.push(event)
      }
    } finally {
      depth -= 1
    }
    if (depth === 0) {
      if (refoldPending) {
        refoldPending = false
        refoldAll()
      }
      for (const listener of listeners) listener()
    }
  }
  return {
    push: (event) => foldBatch([event]),
    pushMany: (events) => {
      if (events.length > 0) foldBatch(events)
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getView: () => view,
    hasEvents: () => log.lastSeq() !== null,
    listeners: () => listeners,
    reset: () => {
      log.reset()
      view = initialView
      extendsTail = false
      refoldPending = false
      for (const listener of listeners) listener()
    },
  }
}

const stores = new Map<string, SessionViewStore>()
/**
 * Sessions whose log replay reached the server's replay boundary (specs/web
 * R24): their store holds the whole history, so opening them again replays
 * nothing. A store that merely holds events — live frames of a session that
 * was streaming in the background, or a replay cut off on the way out — is
 * NOT hydrated; it is missing everything before its first frame.
 */
const hydrated = new Set<string>()

/**
 * Store recycling 〔2026-12-13 补 · 代码审查, R147〕: the registry used to
 * grow forever — every event minted a store, `session.deleted` included,
 * and long sessions accumulated turns without bound. Two rules now apply:
 *
 * - `session.deleted` drops the session's store and hydrated mark instead
 *   of building one (and never builds one for an unknown deleted id).
 * - At most {@link MAX_SESSION_VIEW_STORES} non-active stores are kept,
 *   LRU by last access (the open session is never evicted). An evicted
 *   session replays from `Last-Event-ID: 0` again on its next open, exactly
 *   like a page reload would.
 */
const MAX_SESSION_VIEW_STORES = 16

const activeSession: { current: string | null } = { current: null }

/** The session whose store must never be evicted (the open one, if any). */
export function setActiveSessionView(sessionId: string | null): void {
  activeSession.current = sessionId
}

/** Test introspection for the eviction rules. */
export function sessionViewStoreCountForTests(): number {
  return stores.size
}

function dropStore(sessionId: string): void {
  notifyStore(sessionId)
  stores.delete(sessionId)
  hydrated.delete(sessionId)
  sessionStatusStore.set(sessionId, initialView.status)
}

function storeOf(sessionId: string): SessionViewStore {
  let store = stores.get(sessionId)
  if (store !== undefined) {
    // LRU touch: re-insert to move the id to the back of the iteration order.
    stores.delete(sessionId)
    stores.set(sessionId, store)
    return store
  }
  store = createSessionViewStore()
  stores.set(sessionId, store)
  while (stores.size > MAX_SESSION_VIEW_STORES) {
    let evicted = false
    for (const key of stores.keys()) {
      if (key === activeSession.current) continue
      dropStore(key)
      evicted = true
      break
    }
    if (!evicted) break
  }
  return store
}

/** Test introspection: the raw store of one session (creates if absent). */
export function useSessionViewStoreForTests(sessionId: string): SessionViewStore {
  return storeOf(sessionId)
}

/** Test introspection: whether the registry currently holds the id. */
export function hasSessionViewStoreForTests(sessionId: string): boolean {
  return stores.has(sessionId)
}

/**
 * Routes one stream event to its session's store and mirrors the folded
 * status into the shared status store. This is the single entry point the
 * stream provider (and tests with a fake stream) use. Global events — the
 * server marks them with the empty sessionId (§3.3; `notification.created`
 * et al.) — have no session store: they are dropped here, and consumers that
 * care (the notification bell) tap the stream separately.
 */
export function ingestEvent(event: Event): void {
  if (event.sessionId === '') return
  // R147: a deleted session loses its store (never gains one).
  if (event.type === 'session.deleted') {
    if (!stores.has(event.sessionId)) return
    dropStore(event.sessionId)
    return
  }
  const store = storeOf(event.sessionId)
  store.push(event)
  sessionStatusStore.set(event.sessionId, store.getView().status)
}

/**
 * The batched `ingestEvent` (the history replay, hydrate.ts): one store
 * notification and one status write per session, however many frames.
 * Global events are dropped and `session.deleted` handled as in
 * `ingestEvent`.
 */
export function ingestEvents(events: readonly Event[]): void {
  const batches = new Map<string, Event[]>()
  for (const event of events) {
    if (event.sessionId === '') continue
    if (event.type === 'session.deleted') {
      ingestEvent(event)
      continue
    }
    const batch = batches.get(event.sessionId)
    if (batch === undefined) batches.set(event.sessionId, [event])
    else batch.push(event)
  }
  for (const [sessionId, batch] of batches) {
    const store = storeOf(sessionId)
    store.pushMany(batch)
    sessionStatusStore.set(sessionId, store.getView().status)
  }
}

/** True when the session's log replay reached the boundary (R24). */
export function sessionViewIsHydrated(sessionId: string): boolean {
  return hydrated.has(sessionId)
}

/** Marks the session's store as holding its complete history (R24). */
export function markSessionViewHydrated(sessionId: string): void {
  hydrated.add(sessionId)
  notifyStore(sessionId)
}

function notifyStore(sessionId: string): void {
  const store = stores.get(sessionId)
  if (store === undefined) return
  for (const listener of store.listeners()) listener()
}

/**
 * Reactive read of the hydration mark 〔2026-12-13 补 · 代码审查〕: the
 * empty-state decision (R84) must not greet over real history, so it needs
 * to know "the replay is done". `markSessionViewHydrated` and
 * `resetSessionView` notify the session's store listeners, so a mounted
 * page re-renders when the answer flips.
 */
export function useSessionViewHydrated(sessionId: string | null): boolean {
  const subscribe = useCallback(
    (listener: () => void) =>
      sessionId === null ? () => {} : storeOf(sessionId).subscribe(listener),
    [sessionId],
  )
  const getSnapshot = useCallback(
    () => (sessionId === null ? false : sessionViewIsHydrated(sessionId)),
    [sessionId],
  )
  return useSyncExternalStore(subscribe, getSnapshot, () => false)
}

/**
 * Drops one session's folded view and its hydrated mark (〔2026-12-13 补 ·
 * 代码审查〕, specs/http S-15 E26/E27): after a truncate-and-resend the
 * server log no longer holds the rewound frames, so the old fold — which the
 * protocol has no event to cut — is discarded and the page replays the log
 * from its new start. The store is emptied in place, never replaced: the
 * mounted page subscribes to the store object, and a fresh one would leave
 * it attached to a dead store — hearing nothing of the replay. A store that
 * does not exist is left alone.
 */
export function resetSessionView(sessionId: string): void {
  hydrated.delete(sessionId)
  const store = stores.get(sessionId)
  // The reset notification follows the cleared hydrated mark, so a reader
  // that re-renders on it sees both.
  if (store !== undefined) store.reset()
  sessionStatusStore.set(sessionId, initialView.status)
}

/** Test isolation: drops every folded view (status store resets itself). */
export function resetSessionViews(): void {
  stores.clear()
  hydrated.clear()
  sessionStatusStore.reset()
}

/**
 * The SessionView of one session, live-updated from the event stream.
 * `null` (the new-session page) always yields the untouched initial view.
 */
export function useSessionView(sessionId: string | null): SessionView {
  // R147: the reader is the open session — its store is eviction-exempt.
  if (sessionId !== null) setActiveSessionView(sessionId)
  const subscribe = useCallback(
    (listener: () => void) => (sessionId === null ? () => {} : storeOf(sessionId).subscribe(listener)),
    [sessionId],
  )
  const getSnapshot = useCallback(
    () => (sessionId === null ? initialView : storeOf(sessionId).getView()),
    [sessionId],
  )
  return useSyncExternalStore(subscribe, getSnapshot, () => initialView)
}
