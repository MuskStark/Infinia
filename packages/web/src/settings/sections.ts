// Settings skeleton data (F4.1; regrouped by card U1 / specs/web/SPEC.md
// R72 to match the real Cherry Studio settings window, superseding the W13
// layout in R43): the navigation as a plain table — an untitled head group,
// then 工具 / 运行 / 效率 / 其他 — with their sections, i18n label keys and
// sidebar icon names, so the page stays generic markup and a new section is a
// data change. Sections without real content yet render a placeholder card
// from settings/pages (R72's contract: every visible entry has a page
// module). Nav copy is decoupled from page h1 copy where they differ
// (providers/chat/permissions/webSearch keep their section keys for the
// pages; the nav reads the Cherry copy via app.settings.nav.*). The 默认模型
// entry belongs to card U3 (settings/providers/DefaultModelPage.tsx) and is
// deliberately absent here.
export type SettingsGroupId = 'head' | 'tools' | 'runtime' | 'efficiency' | 'other'

/** Group captions; the head group is untitled like Cherry's. */
export type SettingsGroupLabelKey =
  | 'app.settings.group.tools'
  | 'app.settings.group.runtime'
  | 'app.settings.group.efficiency'
  | 'app.settings.group.other'

export type SettingsSectionLabelKey =
  | 'app.settings.nav.profile'
  | 'app.settings.nav.providers'
  | 'app.settings.nav.defaultModel'
  | 'app.settings.nav.agentService'
  | 'app.settings.nav.localModels'
  | 'app.settings.nav.apiGateway'
  | 'app.settings.section.mcp'
  | 'app.settings.section.skills'
  | 'app.settings.nav.builtinTools'
  | 'app.settings.nav.permissions'
  | 'app.settings.nav.webSearch'
  | 'app.settings.section.general'
  | 'app.settings.section.appearance'
  | 'app.settings.section.notifications'
  | 'app.settings.nav.voice'
  | 'app.settings.section.dataUsage'
  | 'app.settings.nav.archive'
  | 'app.settings.nav.usage'
  | 'app.settings.nav.chat'
  | 'app.settings.nav.channels'
  | 'app.settings.nav.deviceConnections'
  | 'app.settings.section.shortcuts'
  | 'app.settings.nav.quickAssistant'
  | 'app.settings.nav.anticipateHelper'
  | 'app.settings.section.logs'
  | 'app.settings.section.updates'
  | 'app.settings.section.about'

/** The sidebar glyph for a section; resolved by SETTINGS_ICONS (R44/R72). */
export type SettingsIconName =
  | 'profile'
  | 'providers'
  | 'defaultModel'
  | 'agentService'
  | 'localModels'
  | 'apiGateway'
  | 'mcp'
  | 'skills'
  | 'builtinTools'
  | 'permissions'
  | 'webSearch'
  | 'general'
  | 'appearance'
  | 'notifications'
  | 'voice'
  | 'dataUsage'
  | 'archive'
  | 'usage'
  | 'chat'
  | 'channels'
  | 'deviceConnections'
  | 'shortcuts'
  | 'quickAssistant'
  | 'anticipateHelper'
  | 'logs'
  | 'updates'
  | 'about'

/** Sections that render a real page instead of a placeholder card. */
export type SettingsSectionPage =
  | 'profile'
  | 'providers'
  | 'defaultModel'
  | 'permissions'
  | 'webSearch'
  | 'chat'
  | 'appearance'
  | 'mcp'
  | 'skills'
  | 'general'
  | 'notifications'
  | 'shortcuts'
  | 'data'
  | 'usage'
  | 'updates'
  | 'about'
  | 'logs'

export interface SettingsSectionDef {
  /** The route param of /settings/<id>; also the deep-link key. */
  id: string
  /** The nav label key (Cherry copy; may differ from the page h1 key). */
  labelKey: SettingsSectionLabelKey
  /** The sidebar glyph; drawn in navIcons.tsx (R44). */
  icon: SettingsIconName
  /** The real page this section renders, if any; else a placeholder card. */
  page?: SettingsSectionPage
  /** Renders the grey Beta badge on the nav row's right edge (R71). */
  beta?: boolean
}

export interface SettingsGroupDef {
  id: SettingsGroupId
  /** Untitled for the head group (R71), like Cherry's. */
  labelKey?: SettingsGroupLabelKey
  sections: readonly SettingsSectionDef[]
}

export const SETTINGS_GROUPS: readonly SettingsGroupDef[] = [
  {
    // R71/R72: the head group has no caption — items start directly, and the
    // first entry itself is 个人信息 (profile).
    id: 'head',
    sections: [
      // R134 (card R10.24): the account + cloud-service page replaces the
      // U1 placeholder card.
      { id: 'profile', labelKey: 'app.settings.nav.profile', icon: 'profile', page: 'profile' },
      { id: 'providers', labelKey: 'app.settings.nav.providers', icon: 'providers', page: 'providers' },
      // R71: Cherry carries the grey Beta badge on this row.
      { id: 'agentService', labelKey: 'app.settings.nav.agentService', icon: 'agentService', beta: true },
      // R79 (card U3): the 默认模型 real page. Screenshot order (R72) puts it
      // after 智能体服务, before 本地模型 — R79's "紧随 providers 之后" does
      // not match the reference screenshots (flagged in the U1 report).
      { id: 'defaultModel', labelKey: 'app.settings.nav.defaultModel', icon: 'defaultModel', page: 'defaultModel' },
      { id: 'localModels', labelKey: 'app.settings.nav.localModels', icon: 'localModels' },
      { id: 'apiGateway', labelKey: 'app.settings.nav.apiGateway', icon: 'apiGateway' },
    ],
  },
  {
    id: 'tools',
    labelKey: 'app.settings.group.tools',
    sections: [
      { id: 'mcp', labelKey: 'app.settings.section.mcp', icon: 'mcp', page: 'mcp' },
      { id: 'skills', labelKey: 'app.settings.section.skills', icon: 'skills', page: 'skills' },
      { id: 'builtinTools', labelKey: 'app.settings.nav.builtinTools', icon: 'builtinTools' },
      // R32 (card W9) / R72: our section, kept in the matching group.
      { id: 'permissions', labelKey: 'app.settings.nav.permissions', icon: 'permissions', page: 'permissions' },
      // R33 (card W9) / R72.
      { id: 'webSearch', labelKey: 'app.settings.nav.webSearch', icon: 'webSearch', page: 'webSearch' },
    ],
  },
  {
    id: 'runtime',
    labelKey: 'app.settings.group.runtime',
    sections: [
      { id: 'general', labelKey: 'app.settings.section.general', icon: 'general', page: 'general' },
      { id: 'appearance', labelKey: 'app.settings.section.appearance', icon: 'appearance', page: 'appearance' },
      { id: 'notifications', labelKey: 'app.settings.section.notifications', icon: 'notifications', page: 'notifications' },
      { id: 'voice', labelKey: 'app.settings.nav.voice', icon: 'voice' },
      // R72: the F4.9 data & usage page split — the 数据 entry keeps the old
      // route id so existing deep links keep working; the 用量 half moved to
      // its own section (usage) and page.
      { id: 'dataUsage', labelKey: 'app.settings.section.dataUsage', icon: 'dataUsage', page: 'data' },
      { id: 'archive', labelKey: 'app.settings.nav.archive', icon: 'archive' },
      { id: 'usage', labelKey: 'app.settings.nav.usage', icon: 'usage', page: 'usage' },
      // R8 (card W1) / R72: our 对话 settings, kept at the group's end.
      { id: 'chat', labelKey: 'app.settings.nav.chat', icon: 'chat', page: 'chat' },
    ],
  },
  {
    id: 'efficiency',
    labelKey: 'app.settings.group.efficiency',
    sections: [
      { id: 'channels', labelKey: 'app.settings.nav.channels', icon: 'channels' },
      { id: 'deviceConnections', labelKey: 'app.settings.nav.deviceConnections', icon: 'deviceConnections' },
      { id: 'shortcuts', labelKey: 'app.settings.section.shortcuts', icon: 'shortcuts', page: 'shortcuts' },
      { id: 'quickAssistant', labelKey: 'app.settings.nav.quickAssistant', icon: 'quickAssistant' },
      { id: 'anticipateHelper', labelKey: 'app.settings.nav.anticipateHelper', icon: 'anticipateHelper' },
    ],
  },
  {
    // R72: the tail group for our 日志/更新/关于 pages.
    id: 'other',
    labelKey: 'app.settings.group.other',
    sections: [
      { id: 'logs', labelKey: 'app.settings.section.logs', icon: 'logs', page: 'logs' },
      { id: 'updates', labelKey: 'app.settings.section.updates', icon: 'updates', page: 'updates' },
      { id: 'about', labelKey: 'app.settings.section.about', icon: 'about', page: 'about' },
    ],
  },
]

/** The section definition for a route param, or null for an unknown one. */
export function findSettingsSection(id: string): SettingsSectionDef | null {
  for (const group of SETTINGS_GROUPS) {
    for (const section of group.sections) {
      if (section.id === id) return section
    }
  }
  return null
}

/** The label key of a settings section id, or null when unknown. */
export function settingsSectionLabelKey(id: string): SettingsSectionLabelKey | null {
  return findSettingsSection(id)?.labelKey ?? null
}
