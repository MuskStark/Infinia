/*
 * Shortcut registry (card F4.8, minimal version; card U14 / specs/web
 * R106 retired the `listBar` action; 〔2026-12-13 补 · 用户令「灰色设置全部可调」·
 * specs/web R91〕the registry now carries every action the app can actually
 * dispatch — palette, search, new session, settings, print, exit fullscreen,
 * and the three window-zoom steps (desktop only, via the host zoom control).
 * The 显示应用 row is NOT here: its combo is an OS-wide global shortcut the
 * Electron main process registers (`ext.desktop.showAppKey`, specs/desktop
 * R29 ⑥), not a document-level one.
 *
 * Each action has a stable id, an i18n label key and a default key bound
 * with the platform Mod (`plain: true` marks the one plain-key default —
 * Escape, which exits fullscreen natively; the listener only prevents it
 * when the action is disabled). User overrides are single key characters
 * persisted under `shortcuts.bindings` in the settings `client` group; the
 * per-row enable states persist under `shortcuts.enabled` (absent = on).
 * A stale persisted `listBar` entry is an unknown id and resolveShortcutKeys
 * drops it.
 */

export type ShortcutActionId =
  | 'palette'
  | 'search'
  | 'newSession'
  | 'settings'
  | 'print'
  | 'fullscreenExit'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomReset'

export interface ShortcutActionDef {
  id: ShortcutActionId
  labelKey: string
  /** The default key character (lowercase), bound with the platform Mod. */
  defaultKey: string
  /**
   * The default is a plain key (no Mod): today only Escape — fullscreen exit
   * happens natively, and the listener intervenes only to enforce a
   * disabled switch (specs/web R91 〔2026-12-13 补〕).
   */
  plain?: boolean | undefined
}

export const SHORTCUT_ACTIONS: readonly ShortcutActionDef[] = [
  { id: 'palette', labelKey: 'app.shortcuts.action.palette', defaultKey: 'k' },
  { id: 'search', labelKey: 'app.shortcuts.action.search', defaultKey: 'f' },
  { id: 'newSession', labelKey: 'app.shortcuts.action.newSession', defaultKey: 'n' },
  { id: 'settings', labelKey: 'app.shortcuts.action.settings', defaultKey: ',' },
  { id: 'print', labelKey: 'app.shortcuts.row.print', defaultKey: 'p' },
  { id: 'fullscreenExit', labelKey: 'app.shortcuts.row.exitFullscreen', defaultKey: 'escape', plain: true },
  { id: 'zoomIn', labelKey: 'app.shortcuts.row.zoomIn', defaultKey: '=' },
  { id: 'zoomOut', labelKey: 'app.shortcuts.row.zoomOut', defaultKey: '-' },
  { id: 'zoomReset', labelKey: 'app.shortcuts.row.zoomReset', defaultKey: '0' },
]

/** Action ids that may appear in persisted `shortcuts.bindings` values. */
export const SHORTCUT_BINDING_KEYS: readonly ShortcutActionId[] = SHORTCUT_ACTIONS.map((a) => a.id)

/** The out-of-the-box id → key map the global listener falls back to. */
export const DEFAULT_ACTION_KEYS: Record<ShortcutActionId, string> = Object.fromEntries(
  SHORTCUT_ACTIONS.map((action) => [action.id, action.defaultKey]),
) as Record<ShortcutActionId, string>

/** The escape key never carries a Mod; store/compare it verbatim. */
function normalizeKey(key: string, plain: boolean): string {
  return plain ? key.toLowerCase() : key.length === 1 ? key.toLowerCase() : ''
}

/**
 * Merges persisted overrides over the defaults; unknown ids or keys are
 * dropped so a malformed document yields plain defaults.
 */
export function resolveShortcutKeys(overrides: Record<string, string>): Record<ShortcutActionId, string> {
  const resolved = {} as Record<ShortcutActionId, string>
  for (const action of SHORTCUT_ACTIONS) {
    const key = overrides[action.id]
    resolved[action.id] = typeof key === 'string' && (key.length === 1 || action.plain === true)
      ? normalizeKey(key, action.plain === true) || action.defaultKey
      : action.defaultKey
  }
  return resolved
}

/**
 * Parses the per-row enable map (`client.shortcuts.enabled`): only known
 * action ids with boolean values survive; absent = enabled.
 */
export function resolveShortcutEnabled(enabled: Record<string, unknown>): Record<ShortcutActionId, boolean> {
  const resolved = {} as Record<ShortcutActionId, boolean>
  for (const action of SHORTCUT_ACTIONS) {
    resolved[action.id] = enabled[action.id] !== false
  }
  return resolved
}

/**
 * The first conflicting pair in a key map (same normalized key on two
 * actions), or null when every action has its own key. The settings page
 * refuses to save a binding that would create a conflict (F4.8 acceptance).
 */
export function findShortcutConflict(
  keys: Record<ShortcutActionId, string>,
): { first: ShortcutActionId; second: ShortcutActionId; key: string } | null {
  const ids = SHORTCUT_BINDING_KEYS
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) {
      const a = ids[i]!
      const b = ids[j]!
      if (keys[a] === keys[b]) return { first: a, second: b, key: keys[a]! }
    }
  }
  return null
}

/**
 * Display text for a Mod combo: `⌘ K` on Apple platforms, `Ctrl K`
 * elsewhere (the same modifier rule as the global listener).
 */
export function formatShortcutCombo(key: string, apple: boolean): string {
  const label = key === ',' ? ',' : key.toUpperCase()
  return apple ? `⌘ ${label}` : `Ctrl ${label}`
}
