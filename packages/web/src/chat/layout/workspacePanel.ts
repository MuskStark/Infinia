// Workspace panel visibility (card F2.15 wiring). The right-hand split
// column of the chat page toggles from the title bar; the choice persists
// to localStorage so it survives reloads — the same persist-a-flag contract
// the list bar's collapsed flag used to follow before R106 removed that
// collapse (its own storage key, unaffected).
import { useCallback, useSyncExternalStore } from 'react'

export const WORKSPACE_PANEL_OPEN_STORAGE_KEY = 'infinia.workspacePanel.open'

/** localStorage read that never throws; anything but 'true' is closed. */
function readStoredOpen(): boolean {
  try {
    return localStorage.getItem(WORKSPACE_PANEL_OPEN_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

function writeStoredOpen(open: boolean): void {
  try {
    localStorage.setItem(WORKSPACE_PANEL_OPEN_STORAGE_KEY, open ? 'true' : 'false')
  } catch {
    // Storage unavailable (private mode etc.): the choice stays session-local.
  }
}

const listeners = new Set<() => void>()
let open = readStoredOpen()

function notify(): void {
  for (const listener of listeners) listener()
}

/** The persisted open flag as an observable store. */
export const workspacePanelStore = {
  isOpen(): boolean {
    return open
  },
  setOpen(next: boolean): void {
    if (next === open) return
    open = next
    writeStoredOpen(open)
    notify()
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
}

/** Reactive [open, setOpen] pair (title-bar toggle + layout + page). */
export function useWorkspacePanelOpen(): [boolean, (open: boolean) => void] {
  const subscribe = useCallback((listener: () => void) => workspacePanelStore.subscribe(listener), [])
  const isOpen = useSyncExternalStore(subscribe, workspacePanelStore.isOpen)
  return [isOpen, workspacePanelStore.setOpen]
}

/** Test isolation: re-seeds the store from localStorage (tests clear it). */
export function resetWorkspacePanelStoreForTests(): void {
  open = readStoredOpen()
  notify()
}
