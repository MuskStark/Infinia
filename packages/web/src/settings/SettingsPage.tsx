/*
 * Settings window shell (F4.1; rebuilt by card U1, specs/web/SPEC.md
 * R71–R73 to match Cherry Studio's settings window; card U5 / R100 mounts it
 * as its own window route — no main tab band, no icon rail): the window
 * title bar (「← 返回」 + the frameless-desktop window keys) over the
 * grouped navigation column beside the detail area. Every entry in the
 * sections table renders a real page (providers card W2/C1-C12, chat W1,
 * permissions / webSearch card W9, appearance F4.7, MCP servers F4.5,
 * extensions overview F4.6, general / notifications / shortcuts F4.8, data
 * F4.9 split, logs F4.11, updates / about F4.10); the Cherry entries without
 * an Infinia feature yet render the honest placeholder card from
 * settings/pages (R72). No page renders an in-section heading — the nav
 * already says where you are and the content region carries the accessible
 * label instead (R101). R126 ⑤ (card R9.4) gives the window the main
 * window's rounded-panel frame: sidebar-coloured shell, the 44px title row
 * (--tabbar-h, no bottom rule), then an inset area (--shell-inset on the
 * left/right/bottom) holding the rounded settings-panel; the nav column
 * (250px, 0.5px right rule) and the detail area sit inside the panel.
 * R128 ②: the detail area is a plain layout box — no padding, no own
 * scrolling; each section's body renders its own content column
 * (`settings-column`) that owns both (supersedes R110's single
 * settings-detail scroller and R121's p-6). Deep links are the route param
 * itself (/settings/<section>); the MCP section additionally mirrors the
 * selected server into the ?server= parameter for deep links from the
 * overview.
 */
import type { ReactNode } from 'react'
import { useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { ExtensionsPage } from '../extensions/ExtensionsPage.js'
import { AboutPage } from './AboutPage.js'
import { AppearancePage } from './AppearancePage.js'
import { ChatSettingsPage } from './ChatSettingsPage.js'
import { GeneralPage } from './GeneralPage.js'
import { LogsPage } from './LogsPage.js'
import { McpSettingsPage, type McpSelection } from './mcp/McpSettingsPage.js'
import { NotificationsPage } from './NotificationsPage.js'
import { PermissionsPage } from './PermissionsPage.js'
import { ProvidersPage } from './providers/ProvidersPage.js'
import { DefaultModelPage } from './providers/DefaultModelPage.js'
import { ShortcutsPage } from './ShortcutsPage.js'
import { UpdatesPage } from './UpdatesPage.js'
import { WebSearchPage } from './WebSearchPage.js'
import { findSettingsSection, settingsSectionLabelKey } from './sections.js'
import { SettingsNav } from './shell/SettingsNav.js'
import { SettingsTitleBar } from './shell/SettingsTitleBar.js'
import {
  AgentServicePage,
  AnticipateHelperPage,
  ApiGatewayPage,
  ArchivePage,
  BuiltinToolsPage,
  ChannelsPage,
  DataPage,
  DeviceConnectionsPage,
  LocalModelsPage,
  ProfilePage,
  QuickAssistantPage,
  UsagePage,
  VoicePage,
} from './pages/index.js'
import type { ComponentType } from 'react'

/** R72: the section ids whose pages are honest placeholders, keyed by id. */
const PLACEHOLDER_PAGES: Record<string, ComponentType> = {
  agentService: AgentServicePage,
  localModels: LocalModelsPage,
  apiGateway: ApiGatewayPage,
  builtinTools: BuiltinToolsPage,
  voice: VoicePage,
  archive: ArchivePage,
  channels: ChannelsPage,
  deviceConnections: DeviceConnectionsPage,
  quickAssistant: QuickAssistantPage,
  anticipateHelper: AnticipateHelperPage,
}

/** The MCP section: selection mirrored into the ?server= deep-link parameter. */
function McpSection(): ReactNode {
  const navigate = useNavigate()
  const search = useSearch({ strict: false })
  const raw = (search as Record<string, unknown>).server
  const selected: McpSelection = raw === 'new' ? 'new' : typeof raw === 'string' && raw !== '' ? raw : null
  return (
    <McpSettingsPage
      selectedId={selected}
      onSelect={(next) => {
        void navigate({
          to: '/settings/$section',
          params: { section: 'mcp' },
          search: next === null ? {} : { server: next },
        })
      }}
    />
  )
}

function SectionBody({ section }: { section: string }): ReactNode {
  const { t } = useTranslation()
  const def = findSettingsSection(section)
  if (def === null) {
    // Unknown deep link: keep the shell and the honest no-content line; the
    // raw id stays only in the content region's aria-label (R101 — no
    // in-page heading, the nav already says where you are).
    return <p className="text-[length:var(--fs-13)] text-[color:var(--text-2)]">{t('app.settings.placeholder.title')}</p>
  }
  switch (def.page) {
    // R134 (card R10.24): the 个人信息 section's real page (account + cloud
    // service cards; the avatar hover card links here).
    case 'profile':
      return <ProfilePage />
    case 'appearance':
      return <AppearancePage />
    case 'chat':
      return <ChatSettingsPage />
    // R13 (card W2): the 模型服务 section's real page (list + form + models).
    case 'providers':
      return <ProvidersPage />
    // R79 (card U3): the 默认模型 section's real page.
    case 'defaultModel':
      return <DefaultModelPage />
    // R32 (card W9): the 权限 section's real page.
    case 'permissions':
      return <PermissionsPage />
    // R33 (card W9): the 网络搜索 section's honest empty state.
    case 'webSearch':
      return <WebSearchPage />
    case 'mcp':
      return <McpSection />
    case 'skills':
      return <ExtensionsPage embedded />
    case 'general':
      return <GeneralPage />
    case 'notifications':
      return <NotificationsPage />
    case 'shortcuts':
      return <ShortcutsPage />
    // R72 (card U1): the F4.9 page split — dataUsage keeps the route id.
    case 'data':
      return <DataPage />
    case 'usage':
      return <UsagePage />
    case 'logs':
      return <LogsPage />
    case 'updates':
      return <UpdatesPage />
    case 'about':
      return <AboutPage />
    default: {
      // R72: Cherry entries without an Infinia feature render their honest
      // placeholder page module (each owns its data-page marker).
      const Placeholder = PLACEHOLDER_PAGES[def.id]
      return Placeholder === undefined ? null : <Placeholder />
    }
  }
}

export function SettingsPage(): ReactNode {
  const params = useParams({ strict: false })
  const section = typeof params.section === 'string' && params.section !== '' ? params.section : 'general'
  const { t } = useTranslation()
  // R101: no in-page section heading anywhere — the nav already says where
  // you are. The content region keeps one accessible label instead (the
  // section's nav copy; an unknown deep link keeps its raw id).
  const labelKey = settingsSectionLabelKey(section)

  return (
    <div data-page="settings" className="flex min-h-0 flex-1 flex-col text-[color:var(--text)]">
      <SettingsTitleBar />
      {/* R126 ⑤: the panel floats over the sidebar ground with the shell
          inset on the left, right and bottom (this window has no rail). */}
      <div
        data-part="settings-inset"
        className="flex min-h-0 min-w-0 flex-1 pb-[var(--shell-inset)] pl-[var(--shell-inset)] pr-[var(--shell-inset)]"
      >
        <div
          data-part="settings-panel"
          className="flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-[12px] border-[0.5px] border-[color:var(--border)] bg-[color:var(--bg)]"
        >
          <SettingsNav activeSection={section} />
          <section
            data-part="settings-detail"
            aria-label={labelKey === null ? section : t(labelKey)}
            // R128 ② (superseding R110's single scroller and R121's p-6): a
            // plain layout box — each section's ContentColumn owns the
            // scrolling and the padding.
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            <SectionBody section={section} />
          </section>
        </div>
      </div>
    </div>
  )
}
