/*
 * 内置工具 page (specs/web/SPEC.md R90, card U8; Cherry Studio
 * `pages/settings/SettingsPage.tsx` built-in-tools sub-navigation and
 * `settingsStyles.ts` submenu styling, AGPL-3.0, rewritten for this
 * project): a sub-navigation column beside the content pane — the layout
 * Cherry uses for its built-in tools, hosting this repo's real tool pages
 * (权限 → PermissionsPage, R32; 网络搜索 → WebSearchPage, R33) instead of
 * the placeholder card. Cherry's own entries (提示词 / 电脑操作 / 浏览器 /
 * 文档处理 / OCR) have no Infinia feature modules and are not rendered;
 * the nav-wide entry set stays R72's. No in-page h1 is added here (R85).
 * R128 ①② (card R9.4): the sub-nav reads like the settings nav, and the
 * pane is only a host — the page it holds is itself the content column.
 */
import { useState } from 'react'
import type { ComponentType, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { PermissionsPage } from '../PermissionsPage.js'
import { WebSearchPage } from '../WebSearchPage.js'
import { SETTINGS_ICONS } from '../navIcons.js'

/** The tools this repo can actually host, in the sub-nav order (R90). */
const TOOLS = [
  { id: 'permissions', icon: 'permissions', labelKey: 'app.settings.nav.permissions' },
  { id: 'webSearch', icon: 'webSearch', labelKey: 'app.settings.nav.webSearch' },
] as const

const COLUMN_CLASS = 'flex w-[250px] min-w-[250px] shrink-0 flex-col border-r-[0.5px] border-[color:var(--border)]'

const HEADER_CLASS =
  'flex h-10 shrink-0 items-center px-2.5 text-[length:var(--fs-14)] font-medium text-[color:var(--text)] select-none'

const LIST_CLASS = 'flex flex-col gap-0.5 px-2.5 pt-2 pb-2.5'

// The weight lives in the state classes only (a `font-normal` on the base
// would tie with the active `font-medium` and, being the later utility, win).
const ITEM_CLASS =
  'flex h-8 cursor-pointer items-center gap-2 rounded-[10px] border-0 px-2.5 text-left text-[length:var(--fs-14)] no-underline transition-colors focus-visible:shadow-[var(--focus)] focus-visible:outline-none [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0'

const ITEM_ACTIVE = 'bg-[color:var(--bg-muted)] font-medium text-[color:var(--text)]'
const ITEM_IDLE = 'font-normal text-[color:var(--text)] hover:bg-[color:var(--bg-muted)]'

type BuiltinToolId = (typeof TOOLS)[number]['id']

export function BuiltinToolsPage(): ReactNode {
  const { t } = useTranslation()
  const [selected, setSelected] = useState<BuiltinToolId>('permissions')

  return (
    <div data-page="settings-builtinTools" className="flex min-h-0 min-w-0 flex-1">
      <nav aria-label={t('app.settings.nav.builtinTools')} data-part="builtin-tools-nav" className={COLUMN_CLASS}>
        <div className={HEADER_CLASS}>{t('app.settings.nav.builtinTools')}</div>
        <div className={LIST_CLASS}>
          {TOOLS.map((tool) => {
            const Icon: ComponentType = SETTINGS_ICONS[tool.icon]
            const active = selected === tool.id
            return (
              <button
                key={tool.id}
                type="button"
                data-part="builtin-tool-item"
                data-tool={tool.id}
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  setSelected(tool.id)
                }}
                className={`${ITEM_CLASS} ${active ? ITEM_ACTIVE : ITEM_IDLE}`}
              >
                <Icon />
                {t(tool.labelKey)}
              </button>
            )
          })}
        </div>
      </nav>
      {/* R128 ②: the hosted page (权限 / 网络搜索) is itself the content
          column — it brings the padding, the centred column and the
          scrolling; the pane only sizes it, so the padding never doubles. */}
      <div data-part="builtin-tool-pane" data-tool={selected} className="flex min-h-0 min-w-0 flex-1 flex-col">
        {selected === 'permissions' ? <PermissionsPage /> : <WebSearchPage />}
      </div>
    </div>
  )
}
