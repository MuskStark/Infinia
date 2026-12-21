// The icon navigation rail as data (card F1.1; card U4 reordered the band,
// specs/web R81; card U13 rebuilt the group to the user's four destinations
// and superseded R81 with specs/web R105): one table of destinations —
// route, i18n key, icon, group, match rule — so the rail JSX stays generic
// and a new destination is a data change, not markup surgery. Visible copy
// lives only in the i18n bundles; this file carries the keys.
export type NavIconName =
  | 'sessions'
  | 'workflows'
  | 'agents'
  | 'schedules'
  | 'store'
  | 'tools'
  | 'help'
  | 'settings'
  | 'sun'
  | 'moon'

export type NavItemGroup = 'main' | 'bottom'

export type NavItemTextKey =
  | 'app.nav.sessions'
  | 'app.nav.workflows'
  | 'app.nav.agents'
  | 'app.nav.schedules'
  | 'app.nav.store'
  | 'app.nav.tools'
  | 'app.nav.help'
  | 'app.nav.settings'

export interface NavItemData {
  /** Stable identifier, also the component key. */
  id: string
  /** Link target; null renders a plain placeholder button (no route yet). */
  to: string | null
  /** i18n key of the accessible name and tooltip text. */
  labelKey: NavItemTextKey
  /** Glyph name resolved through the icon table in ./icons. */
  icon: NavIconName
  /** Main destinations fill the rail top-down; bottom ones close the rail. */
  group: NavItemGroup
  /**
   * When the item counts as the current page: 'exact' compares the pathname,
   * 'prefix' also claims nested paths under `matchBase ?? to` (settings
   * claims every /settings/:section even though it links to /general).
   */
  match: 'exact' | 'prefix'
  matchBase?: string
  /**
   * False keeps a real destination out of the rail while the page and the
   * command palette keep it (R105): 定时任务 left the rail (U13) and is
   * reached from the workflows page header and the palette.
   */
  inRail?: boolean
}

/**
 * Main-group order is the user's four destinations (R105, superseding the
 * R81 Cherry mapping): chat, workflows ("Flow"), the Agent placeholder — a
 * reserved entry for the future agent feature, rendered disabled like the
 * old unwired entries — and the store ("插件"). 定时任务 stays a real page
 * but rides outside the rail (inRail: false); the rail's bottom group is
 * 帮助 → theme quick switch → bell → settings, with settings always last.
 * R124 (card U21) adds the tools page ("工具") as the fifth main entry,
 * directly below the store.
 */
export const NAV_ITEMS: readonly NavItemData[] = [
  { id: 'sessions', to: '/', labelKey: 'app.nav.sessions', icon: 'sessions', group: 'main', match: 'exact' },
  // 「工作流」 opens the last canvas (ui-workflow R40). The entry lives at
  // `/flow` and resolves to a `/workflows/…` route, so the item stays lit
  // from the entry through the canvas it opens.
  { id: 'workflows', to: '/flow', labelKey: 'app.nav.workflows', icon: 'workflows', group: 'main', match: 'prefix', matchBase: '/workflows' },
  { id: 'agents', to: null, labelKey: 'app.nav.agents', icon: 'agents', group: 'main', match: 'exact' },
  { id: 'store', to: '/store', labelKey: 'app.nav.store', icon: 'store', group: 'main', match: 'exact' },
  // R124 (card U21): the tools page — lists the MCP Apps the user can open
  // without the model.
  { id: 'tools', to: '/tools', labelKey: 'app.nav.tools', icon: 'tools', group: 'main', match: 'exact' },
  // R105: out of the rail, alive as a page + palette entry (workflows header
  // link is the second entry point). The icon names its glyph only.
  { id: 'schedules', to: '/schedules', labelKey: 'app.nav.schedules', icon: 'schedules', group: 'main', match: 'exact', inRail: false },
  { id: 'help', to: '/about', labelKey: 'app.nav.help', icon: 'help', group: 'bottom', match: 'exact' },
  {
    id: 'settings',
    to: '/settings/general',
    labelKey: 'app.nav.settings',
    icon: 'settings',
    group: 'bottom',
    match: 'prefix',
    matchBase: '/settings',
  },
]
