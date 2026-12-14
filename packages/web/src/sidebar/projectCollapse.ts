/*
 * Per-project collapse persistence for the project-driven list bar
 * (specs/web R111 ③, card P3): a module store like sidebar/width.ts — the
 * collapsed project ids live in localStorage (`infinia.projects.collapsed`,
 * a JSON array) and the「⋯」header menu's 折叠/展开所有项目 writes the full
 * set at once. Stale or corrupted payloads fall back to the empty set.
 */
import { useCallback, useSyncExternalStore } from 'react'

export const PROJECT_COLLAPSE_STORAGE_KEY = 'infinia.projects.collapsed'

const listeners = new Set<() => void>()
let collapsedIds: readonly string[] = readStoredCollapsedIds()

function readStoredCollapsedIds(): readonly string[] {
  try {
    const stored = localStorage.getItem(PROJECT_COLLAPSE_STORAGE_KEY)
    if (stored === null) return []
    const parsed: unknown = JSON.parse(stored)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((id): id is string => typeof id === 'string')
  } catch {
    return []
  }
}

function persist(): void {
  try {
    localStorage.setItem(PROJECT_COLLAPSE_STORAGE_KEY, JSON.stringify(collapsedIds))
  } catch {
    // Storage unavailable (private mode etc.): the choice stays session-local.
  }
}

function notify(): void {
  for (const listener of listeners) listener()
}

function replace(next: readonly string[]): void {
  const same =
    next.length === collapsedIds.length && next.every((id, index) => id === collapsedIds[index])
  if (same) return
  collapsedIds = next
  persist()
  notify()
}

/** Test isolation: re-seeds the store from localStorage (tests clear it). */
export function resetCollapsedProjectsForTests(): void {
  collapsedIds = readStoredCollapsedIds()
  notify()
}

export const collapsedProjectsStore = {
  getCollapsedIds(): readonly string[] {
    return collapsedIds
  },
  isCollapsed(id: string): boolean {
    return collapsedIds.includes(id)
  },
  setCollapsed(id: string, collapsed: boolean): void {
    replace(collapsed ? [...collapsedIds, id] : collapsedIds.filter((known) => known !== id))
  },
  collapseAll(ids: readonly string[]): void {
    const merged = new Set([...collapsedIds, ...ids])
    replace([...merged])
  },
  expandAll(): void {
    replace([])
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
}

export interface CollapsedProjectsHandle {
  isCollapsed(id: string): boolean
  toggle(id: string): void
  collapseAll(ids: readonly string[]): void
  expandAll(): void
}

/** The store as a hook: stable snapshots, live updates while a drag runs elsewhere. */
export function useCollapsedProjects(): CollapsedProjectsHandle {
  const collapsed = useSyncExternalStore(
    (listener) => collapsedProjectsStore.subscribe(listener),
    collapsedProjectsStore.getCollapsedIds,
  )
  const isCollapsed = useCallback((id: string) => collapsed.includes(id), [collapsed])
  return {
    isCollapsed,
    toggle: (id) => collapsedProjectsStore.setCollapsed(id, !collapsedProjectsStore.isCollapsed(id)),
    collapseAll: (ids) => collapsedProjectsStore.collapseAll(ids),
    expandAll: () => collapsedProjectsStore.expandAll(),
  }
}
