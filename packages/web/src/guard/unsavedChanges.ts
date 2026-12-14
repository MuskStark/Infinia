// Unsaved-changes registry (card F1.7). Pages declare dirty state by key;
// NavigationGuard consults the registry when a navigation is about to leave.
// Plain module map + subscribers (a future "unsaved" indicator can subscribe;
// the guard itself only needs the synchronous check inside shouldBlockFn).
import { useEffect } from 'react'

const dirtyKeys = new Set<string>()
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

/** Sets or clears one key's dirty flag; no-ops when the flag is unchanged. */
export function setUnsavedChanges(key: string, dirty: boolean): void {
  if (dirty) {
    if (dirtyKeys.has(key)) return
    dirtyKeys.add(key)
  } else {
    if (!dirtyKeys.has(key)) return
    dirtyKeys.delete(key)
  }
  notify()
}

/** Clears one key (component unmounted / saved). */
export function clearUnsavedChanges(key: string): void {
  setUnsavedChanges(key, false)
}

/** True while any page has registered unsaved changes. */
export function hasUnsavedChanges(): boolean {
  return dirtyKeys.size > 0
}

/** Snapshot of the dirty keys (diagnostics, future indicator UI). */
export function unsavedChangeKeys(): string[] {
  return [...dirtyKeys]
}

export function subscribeUnsavedChanges(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Test isolation: drops every registration. */
export function resetUnsavedChangesForTests(): void {
  dirtyKeys.clear()
  notify()
}

/**
 * Declares unsaved changes for `key` while the calling component is mounted
 * (and while `dirty` stays true). `key === null` registers nothing — pages
 * without a guarded editor pass null. The cleanup clears the key, so leaving
 * the page can never leave a stale registration behind.
 */
export function useUnsavedChanges(key: string | null, dirty: boolean): void {
  useEffect(() => {
    if (key === null) return
    setUnsavedChanges(key, dirty)
    return () => {
      clearUnsavedChanges(key)
    }
  }, [key, dirty])
}
