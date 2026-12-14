// List bar visibility (card F2.1; card U14 / specs/web R106 removed the
// collapse half). One condition hides the session list bar beside the chat
// now: a narrow viewport. The bar spans the window edge-to-edge in the
// shell grid — there is no sized container ancestor to query
// (the ui-v1 mockup (archived outside the repository) lays the app out on the viewport, and the F0.7
// shell keeps that grid) — so the check is a plain media query. The old
// user-collapsed flag (`infinia.sidebar.collapsed`, listBarStore, the
// header toggle and the Mod+B shortcut) is gone: a stale localStorage
// payload has no reader and stays untouched.
import { useCallback, useSyncExternalStore } from 'react'

/** Below this width the list bar hides. */
export const NARROW_LIST_BAR_QUERY = '(max-width: 959.98px)'

/**
 * Reactive media query. Environments without matchMedia (jsdom before a
 * test installs its stub) read as "not matching", so production rendering
 * never depends on the guard.
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (listener: () => void) => {
      const list = window.matchMedia?.(query)
      if (list === undefined) return () => {}
      list.addEventListener('change', listener)
      return () => {
        list.removeEventListener('change', listener)
      }
    },
    [query],
  )
  const getSnapshot = useCallback(() => window.matchMedia?.(query)?.matches ?? false, [query])
  return useSyncExternalStore(subscribe, getSnapshot, () => false)
}
