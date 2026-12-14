// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: restyled from the upstream
// DataSettings submenu classes to the Infinia design tokens; the panel is
// local state instead of a route search param (the settings shell owns the
// route).
/*
 * The data page's submenu column (card U7, specs/web/SPEC.md R92; 2026-12-13
 * 修订 · 数据设置接线卡): eight entries — 数据目录 plus the local/cloud
 * backup, import/export and Obsidian groups. The S3/Notion/语雀/Joplin/思源
 * entries of the upstream menu are removed (deferred integrations, R92 修订
 * — removed rather than shown disabled); every remaining entry has a real
 * panel.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import {
  CloudUploadIcon,
  FileTextIcon,
  FolderGearIcon,
  FolderOutputIcon,
  ImportIcon,
  NutstoreIcon,
  ObsidianIcon,
} from './icons.js'

export type DataPanelId =
  | 'data'
  | 'localBackup'
  | 'webdav'
  | 'nutstore'
  | 'importSettings'
  | 'exportMenu'
  | 'markdownExport'
  | 'obsidian'

export const DEFAULT_DATA_PANEL: DataPanelId = 'data'

interface SubmenuEntry {
  key: DataPanelId
  labelKey: string
  icon: ReactNode
}

interface SubmenuGroup {
  captionKey: string | null
  entries: SubmenuEntry[]
}

/** The menu in Cherry's order: entry, then captioned groups. */
const GROUPS: readonly SubmenuGroup[] = [
  {
    captionKey: null,
    entries: [{ key: 'data', labelKey: 'app.settings.data.dataTitle', icon: <FolderGearIcon /> }],
  },
  {
    captionKey: 'app.settings.data.divider.cloud',
    entries: [
      { key: 'localBackup', labelKey: 'app.settings.data.panel.localBackup', icon: <FolderGearIcon /> },
      { key: 'webdav', labelKey: 'app.settings.data.panel.webdav', icon: <CloudUploadIcon /> },
      { key: 'nutstore', labelKey: 'app.settings.data.panel.nutstore', icon: <NutstoreIcon /> },
    ],
  },
  {
    captionKey: 'app.settings.data.divider.import',
    entries: [{ key: 'importSettings', labelKey: 'app.settings.data.panel.import', icon: <ImportIcon /> }],
  },
  {
    captionKey: 'app.settings.data.divider.export',
    entries: [
      { key: 'exportMenu', labelKey: 'app.settings.data.panel.exportMenu', icon: <FolderOutputIcon /> },
      { key: 'markdownExport', labelKey: 'app.settings.data.panel.markdown', icon: <FileTextIcon /> },
    ],
  },
  {
    captionKey: 'app.settings.data.divider.notes',
    entries: [{ key: 'obsidian', labelKey: 'app.settings.data.panel.obsidian', icon: <ObsidianIcon /> }],
  },
]

const ITEM_CLASS =
  'flex h-8 w-full cursor-pointer items-center gap-2 rounded-[10px] px-2.5 text-left text-[length:var(--fs-14)] text-[color:var(--text)] transition-colors hover:bg-[color:var(--bg-muted)]'
const ITEM_ACTIVE_CLASS = 'bg-[color:var(--bg-muted)] font-medium'

export function DataSubmenu({
  active,
  onSelect,
}: {
  active: DataPanelId
  onSelect: (panel: DataPanelId) => void
}): ReactNode {
  const { t } = useTranslation()
  return (
    <div data-part="data-submenu" className="flex w-[250px] shrink-0 flex-col border-r-[0.5px] border-[color:var(--border)] pr-1">
      <div data-part="data-submenu-header" className="px-2.5 pt-1 pb-2 text-[length:var(--fs-15)] font-semibold text-[color:var(--text)]">
        {t('app.settings.data.title')}
      </div>
      <nav className="flex flex-col gap-0.5 px-2.5 pb-2.5" aria-label={t('app.settings.data.title')}>
        {GROUPS.map((group, groupIndex) => (
          <div key={group.captionKey ?? `head-${groupIndex}`}>
            {groupIndex > 0 ? (
              <div role="separator" aria-orientation="horizontal" className="my-1 h-px w-full border-t-[0.5px] border-solid border-[color:var(--border)]" />
            ) : null}
            {group.captionKey !== null ? (
              <div className="px-2.5 pt-2 pb-0.5 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
                {t(group.captionKey)}
              </div>
            ) : null}
            {group.entries.map((entry) => {
              const activeItem = active === entry.key
              return (
                <button
                  key={entry.key}
                  type="button"
                  data-part="data-submenu-item"
                  data-panel={entry.key}
                  aria-current={activeItem ? 'true' : undefined}
                  className={`${ITEM_CLASS} ${activeItem ? ITEM_ACTIVE_CLASS : ''}`}
                  onClick={() => onSelect(entry.key)}
                >
                  <span className="flex size-4 shrink-0 items-center justify-center">{entry.icon}</span>
                  <span className="min-w-0 truncate">{t(entry.labelKey)}</span>
                </button>
              )
            })}
          </div>
        ))}
      </nav>
    </div>
  )
}
