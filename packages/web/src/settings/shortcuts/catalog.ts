/*
 * The shortcuts-page row catalog (card U7, specs/web/SPEC.md R91): Cherry
 * Studio's registered command list (src/shared/utils/command/definitions.ts,
 * read-only reference) filtered to the rows Infinia can actually dispatch —
 * 〔2026-12-13 补 · 用户令「灰色设置全部可调」· R91〕every remaining row is a
 * wired row, so the page has no disabled row left. The rows whose trigger
 * target does not exist (or lives inside session-UI internals this page has
 * no dispatch seam to) were RETIRED from the table: 打开工作区 (no workspace
 * page), 聚焦输入框 / 清空上下文并新建 / 复制上一条 / 引用选中 / 编辑上一条 /
 * 会话内搜索 / 选择模型 / 清空消息 / 重命名会话 / 切换右侧栏 / 删除列表项 /
 * 下一个·上一个助手 / 下一个·上一个话题 (session-internal actions).
 * Wired registry rows map onto packages/web/src/shortcuts; the three zoom
 * rows and the 显示应用 row dispatch through the DESKTOP host (zoom factor
 * control R25 / the OS-wide global shortcut, specs/desktop R29) and are
 * desktop-only rows. Number 1–9 conversation switching lives in the
 * 数字快捷键 card. Card U12 (R104) retired Cherry's tab commands; card U14
 * (R106) its 切换左侧边栏 command.
 */
import type { ShortcutActionId } from '../../shortcuts/shortcutRegistry.js'

/** The 显示应用 row: its combo lives in the desktop group, not the registry. */
export const SHOW_APP_ROW = 'app.window.show'
/** What a row interaction targets: a registry action or the show-app row. */
export type CaptureTarget = ShortcutActionId | 'showApp'

export type ShortcutRowGroup = 'general' | 'topic'

export interface ShortcutRowDef {
  /** Stable row id (the Cherry command id, or ours for the palette row). */
  id: string
  labelKey: string
  group: ShortcutRowGroup
  /**
   * Default binding for display; `Mod` is the platform modifier (⌘ on Apple
   * hosts, Ctrl elsewhere). An empty list = unbound (dashed placeholder).
   */
  defaultTokens: readonly string[]
  /** The wired registry action whose binding this row manages, if any. */
  wiredAction?: ShortcutActionId
  /** Dispatched by the desktop host only (zoom / the global show-app row). */
  desktopOnly?: boolean | undefined
}

export const SHORTCUT_ROWS: readonly ShortcutRowDef[] = [
  { id: 'app.fullscreen.exit', labelKey: 'app.shortcuts.row.exitFullscreen', group: 'general', defaultTokens: ['Escape'], wiredAction: 'fullscreenExit' },
  // Wired extra: Cherry has no command palette; ours is a real listener route.
  { id: 'infinia.palette', labelKey: 'app.shortcuts.action.palette', group: 'general', defaultTokens: ['Mod', 'K'], wiredAction: 'palette' },
  // Wired: the palette is our search entry; the real default key is F, not
  // Cherry's Shift+F (the binding the listener actually accepts wins).
  { id: 'app.search', labelKey: 'app.shortcuts.row.searchMessage', group: 'general', defaultTokens: ['Mod', 'F'], wiredAction: 'search' },
  { id: 'app.print', labelKey: 'app.shortcuts.row.print', group: 'general', defaultTokens: ['Mod', 'P'], wiredAction: 'print' },
  // Wired: same default as Cherry (Mod+,).
  { id: 'app.settings.open', labelKey: 'app.shortcuts.action.settings', group: 'general', defaultTokens: ['Mod', ','], wiredAction: 'settings' },
  // Desktop-only global shortcut: the binding lives in ext.desktop.showAppKey
  // (specs/desktop R29 ⑥), not in the registry — the page captures it the
  // same way and the main process registers CommandOrControl+<key>.
  { id: 'app.window.show', labelKey: 'app.shortcuts.row.showApp', group: 'general', defaultTokens: [], desktopOnly: true },
  { id: 'app.zoom.in', labelKey: 'app.shortcuts.row.zoomIn', group: 'general', defaultTokens: ['Mod', '='], wiredAction: 'zoomIn', desktopOnly: true },
  { id: 'app.zoom.out', labelKey: 'app.shortcuts.row.zoomOut', group: 'general', defaultTokens: ['Mod', '-'], wiredAction: 'zoomOut', desktopOnly: true },
  { id: 'app.zoom.reset', labelKey: 'app.shortcuts.row.zoomReset', group: 'general', defaultTokens: ['Mod', '0'], wiredAction: 'zoomReset', desktopOnly: true },
  // Wired: our new-session action; same default as Cherry (Mod+N).
  { id: 'topic.create', labelKey: 'app.shortcuts.row.newConversation', group: 'topic', defaultTokens: ['Mod', 'N'], wiredAction: 'newSession' },
]

/** The filter groups in Cherry's order; a group with no rows is not shown. */
export const SHORTCUT_GROUPS: readonly { key: ShortcutRowGroup; labelKey: string }[] = [
  { key: 'general', labelKey: 'app.shortcuts.categories.general' },
  { key: 'topic', labelKey: 'app.shortcuts.categories.topic' },
]

/** Count of rows per group for the filter dropdown's counters. */
export function countRowsOfGroup(group: ShortcutRowGroup): number {
  return SHORTCUT_ROWS.filter((row) => row.group === group).length
}

/** The tokens a wired action currently binds: the platform Mod plus its key. */
export function wiredTokensOf(actionKey: string): readonly string[] {
  return actionKey === 'escape' ? ['Escape'] : ['Mod', actionKey]
}

/** The resolved badge tokens of one row (wired rows follow their override). */
export function tokensOfRow(
  row: ShortcutRowDef,
  keys: Record<import('../../shortcuts/shortcutRegistry.js').ShortcutActionId, string>,
): readonly string[] {
  return row.wiredAction === undefined ? row.defaultTokens : wiredTokensOf(keys[row.wiredAction])
}
