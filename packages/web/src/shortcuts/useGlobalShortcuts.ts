// Global keyboard shortcuts (card F1.7, extended by F4.8's minimal registry;
// card U14 / specs/web R106 retired the Mod+B list-bar toggle with the
// sidebar collapse).
// One document-level keydown listener dispatching to injectable actions:
//   Mod+K  togglePalette   (Mod = ⌘ on macOS, Ctrl elsewhere)
//   Mod+F  openPalette     ("聚焦搜索" — the palette is the search entry)
//   Mod+N  newSession      (navigate to `/`)
//   Mod+,  openSettings    (navigate to /settings/general)
//   Mod+P  print           (window.print)
//   Mod+=/-/0  zoom        (desktop only — the host zoom control)
//   Escape exit fullscreen (plain default: the browser exits natively; the
//          listener intervenes ONLY to enforce a disabled switch, R91 补)
// F4.8: the optional `keys` argument carries user overrides from the
// shortcuts settings page (id → key character, via shortcutRegistry). When
// omitted the defaults above apply unchanged. Only the key character is
// rebindable — the modifier stays the platform Mod, so one match rule covers
// every binding. 〔2026-12-13 补 · specs/web R91〕 the optional `enabled`
// argument carries the per-row switches (`client.shortcuts.enabled`): a
// disabled action neither dispatches nor preventDefaults (the browser's own
// binding for that key keeps working).
// 〔2026-12-13 补 · 代码审查; specs/web R141〕 the listener only ever handles
// Mod-keyed combos (platform Mod + one key, no Alt/Shift), and none of them
// edits text: so they fire from a focused text field too — the composer
// holds the focus most of the time, and skipping it there left every global
// shortcut dead. Handled combos call preventDefault to stop browser defaults
// (e.g. Ctrl+B in contenteditable, Cmd+N window shortcuts).
import { useEffect, useRef } from 'react'

import { DEFAULT_ACTION_KEYS, SHORTCUT_ACTIONS, type ShortcutActionId } from './shortcutRegistry.js'

export interface GlobalShortcutActions {
  /** Palette: toggle (Mod+K) or open (Mod+F). */
  togglePalette(): void
  /** Mod+F: open the command palette (its input is the search focus). */
  openPalette(): void
  /** Mod+N: start a new session (navigate to `/`). */
  newSession(): void
  /** Mod+,: open settings (/settings/general). */
  openSettings(): void
  /** Mod+P: print the current page (the browser print dialog). */
  print(): void
  /** Exit the document fullscreen (the fullscreenExit row's dispatch). */
  exitFullscreen(): void
  /** Window zoom (desktop host control; browser builds pass no-ops). */
  zoomIn(): void
  zoomOut(): void
  zoomReset(): void
}

/** True on macOS/iOS hosts, where the shortcut modifier is ⌘ (metaKey). */
export function isApplePlatform(userAgent: string): boolean {
  return /mac/i.test(userAgent)
}

/** Text-entry targets (input/textarea/select/contentEditable). Kept for the
 * callers that route plain keystrokes; the Mod-keyed shortcuts ignore it. */
export function isTextEntryTarget(node: EventTarget | null): boolean {
  if (!(node instanceof HTMLElement)) return false
  const tag = node.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || node.isContentEditable
}

/** The actions each registry id dispatches to. */
const ACTION_DISPATCH: Record<ShortcutActionId, keyof GlobalShortcutActions> = {
  palette: 'togglePalette',
  search: 'openPalette',
  newSession: 'newSession',
  settings: 'openSettings',
  print: 'print',
  fullscreenExit: 'exitFullscreen',
  zoomIn: 'zoomIn',
  zoomOut: 'zoomOut',
  zoomReset: 'zoomReset',
}

const PLAIN_ACTION_IDS = new Set(SHORTCUT_ACTIONS.filter((action) => action.plain === true).map((action) => action.id))

export interface GlobalShortcutOptions {
  /** Per-row enable states (id → boolean, absent = enabled). */
  enabled?: Record<ShortcutActionId, boolean>
}

/**
 * Installs the global shortcut listener. Rebinds when the platform changes;
 * the actions are read through a ref, so callers can pass a new object every
 * render without rebinding the listener (and without stale closures). A new
 * `keys` map (the id → key overrides) or `enabled` map rebinds the listener —
 * both change rarely and the settings page is where they do.
 */
export function useGlobalShortcuts(
  actions: GlobalShortcutActions,
  keys: Record<ShortcutActionId, string> = DEFAULT_ACTION_KEYS,
  options: GlobalShortcutOptions = {},
): void {
  const actionsRef = useRef(actions)
  useEffect(() => {
    actionsRef.current = actions
  }, [actions])

  useEffect(() => {
    const apple = isApplePlatform(window.navigator.userAgent)
    const enabled = options.enabled
    const keyOfAction = new Map<keyof GlobalShortcutActions, string>()
    for (const action of SHORTCUT_ACTIONS) {
      keyOfAction.set(ACTION_DISPATCH[action.id], keys[action.id] ?? '')
    }
    const isEnabled = (id: ShortcutActionId): boolean => enabled?.[id] !== false
    const onKeyDown = (event: KeyboardEvent): void => {
      const mod = apple ? event.metaKey : event.ctrlKey
      if (!mod) {
        // Plain-key rows: Escape exits fullscreen natively, so the only
        // intervention is suppressing it while the row is switched off
        // (specs/web R91 〔2026-12-13 补〕: a disabled switch really disables).
        if (event.key === 'Escape' && !event.altKey && !event.shiftKey && document.fullscreenElement !== null) {
          if (!isEnabled('fullscreenExit')) event.preventDefault()
        }
        return
      }
      if (event.altKey || event.shiftKey) return
      const key = event.key.toLowerCase()
      for (const [actionId, methodName] of Object.entries(ACTION_DISPATCH)) {
        const boundKey = keys[actionId as ShortcutActionId] ?? ''
        if (boundKey === '' || key !== boundKey.toLowerCase()) continue
        if (PLAIN_ACTION_IDS.has(actionId as ShortcutActionId) && boundKey.toLowerCase() === 'escape') continue
        if (!isEnabled(actionId as ShortcutActionId)) return
        event.preventDefault()
        actionsRef.current[methodName]()
        return
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [keys, options.enabled])
}
