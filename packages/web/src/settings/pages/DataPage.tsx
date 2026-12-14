/*
 * 数据 settings (card U7, specs/web/SPEC.md R92; 2026-12-13 修订 · 数据设置
 * 接线卡): Cherry Studio's DataSettings two-column shell — the submenu beside
 * the content window. Every one of the eight entries now has a REAL panel
 * (数据目录 wired: backup/restore/lean/retention/cache/reset; 本地备份;
 * WebDAV/坚果云; 导入/导出; Markdown 导出; Obsidian) — the placeholder card
 * is gone (R92 修订: deferred targets were removed from the menu entirely,
 * not shown disabled). No in-page h1 (card U5 removes them).
 */
import type { ReactNode } from 'react'
import { useState } from 'react'

import { ContentColumn } from '../../app/ContentColumn.js'
import { BasicDataPanel } from './data/BasicDataPanel.js'
import { DataSubmenu, DEFAULT_DATA_PANEL, type DataPanelId } from './data/DataSubmenu.js'
import { CloudPanel } from './data/panels/CloudPanel.js'
import { ImportPanel } from './data/panels/ImportPanel.js'
import { LocalBackupPanel } from './data/panels/LocalBackupPanel.js'
import { ExportPanel, MarkdownExportPanel, ObsidianPanel } from './data/panels/TransferPanels.js'

export function DataPage(): ReactNode {
  const [panel, setPanel] = useState<DataPanelId>(DEFAULT_DATA_PANEL)

  return (
    <div data-page="settings-data" className="flex min-h-0 flex-1">
      <DataSubmenu active={panel} onSelect={setPanel} />
      {/* R128 ② (card R9.4): the pane beside the submenu is the shared
          content column — it owns the scrolling, the padding and the
          centred 768px column (the old overflow-auto + max-w-5xl/p-6 layers
          are gone). */}
      <ContentColumn data-part="settings-column" width="form">
        {panel === 'data' ? <BasicDataPanel /> : null}
        {panel === 'localBackup' ? <LocalBackupPanel /> : null}
        {panel === 'webdav' ? <CloudPanel key="webdav" target="webdav" /> : null}
        {panel === 'nutstore' ? <CloudPanel key="nutstore" target="nutstore" /> : null}
        {panel === 'importSettings' ? <ImportPanel /> : null}
        {panel === 'exportMenu' ? <ExportPanel /> : null}
        {panel === 'markdownExport' ? <MarkdownExportPanel /> : null}
        {panel === 'obsidian' ? <ObsidianPanel /> : null}
      </ContentColumn>
    </div>
  )
}
