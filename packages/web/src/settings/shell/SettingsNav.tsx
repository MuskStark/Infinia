/*
 * Settings navigation column (card U1, specs/web/SPEC.md R71/R72; metrics
 * re-measured by card R9.4, R128 ①): the 250px column inside the rounded
 * settings panel — a 40px 「设置」 heading row (14px medium) with the quiet
 * search icon on its right (the icon swaps in the compact search field,
 * R73), then the grouped entry list from the sections table. Metrics follow
 * Cherry's settingsStyles.ts: 32px rows with 14px text and 16px icons,
 * 10px rounded full-width highlight on the active item, 12px third-tone
 * group captions, invisible lines between groups (the divider element
 * stays, its ground is transparent). Items use the body colour; hover and
 * the active ground are both --bg-muted (active adds the medium weight).
 */
import type { ReactNode } from 'react'
import { useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { SETTINGS_GROUPS, type SettingsSectionDef } from '../sections.js'
import { SETTINGS_ICONS } from '../navIcons.js'
import { SettingsSearch } from './SettingsSearch.js'

// The weight lives in the state classes only: a `font-normal` on the base would
// tie with the active state's `font-medium` and, being the later utility, win.
const ITEM_BASE =
  'flex h-8 items-center gap-2 rounded-[10px] border-0 px-2.5 text-left text-[length:var(--fs-14)] no-underline transition-colors focus-visible:shadow-[var(--focus)] focus-visible:outline-none [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0'
const ITEM_ACTIVE = 'bg-[color:var(--bg-muted)] font-medium text-[color:var(--text)]'
const ITEM_IDLE =
  'font-normal text-[color:var(--text)] hover:bg-[color:var(--bg-muted)]'

const BADGE_CLASS =
  'shrink-0 rounded-[var(--r-pill)] border border-[color:var(--border-strong)] bg-[color:var(--bg-muted)] px-1.5 py-px text-[length:var(--fs-12)] font-normal leading-4 text-[color:var(--text-2)]'

function NavItem({ section, active }: { section: SettingsSectionDef; active: boolean }): ReactNode {
  const { t } = useTranslation()
  const Icon = SETTINGS_ICONS[section.icon]
  return (
    <Link
      to="/settings/$section"
      params={{ section: section.id }}
      data-part="settings-nav-item"
      data-section={section.id}
      aria-current={active ? 'page' : undefined}
      className={[ITEM_BASE, active ? ITEM_ACTIVE : ITEM_IDLE].join(' ')}
    >
      <span data-part="settings-nav-icon" aria-hidden="true" className="flex shrink-0 items-center">
        <Icon />
      </span>
      <span data-part="settings-nav-label" className="min-w-0 flex-1 truncate">
        {t(section.labelKey)}
      </span>
      {section.beta === true && (
        <span data-part="settings-nav-badge" className={BADGE_CLASS}>
          Beta
        </span>
      )}
    </Link>
  )
}

export function SettingsNav({ activeSection }: { activeSection: string }): ReactNode {
  const { t } = useTranslation()
  const navigate = useNavigate()
  // The header mounts either the quiet 设置 heading with the search icon or
  // the expanded search field (R73); a jump or a collapse decision made by
  // the field itself restores the heading.
  const [searchOpen, setSearchOpen] = useState(false)

  const jump = (sectionId: string): void => {
    setSearchOpen(false)
    void navigate({ to: '/settings/$section', params: { section: sectionId } })
  }

  return (
    <nav
      data-part="settings-nav"
      aria-label={t('app.settings.title')}
      className="flex w-[250px] min-w-[250px] shrink-0 flex-col border-r-[0.5px] border-[color:var(--border)] bg-[color:var(--bg)]"
    >
      {searchOpen ? (
        <SettingsSearch onSelect={jump} onCollapse={() => setSearchOpen(false)} />
      ) : (
        <div
          data-part="settings-nav-header"
          className="flex h-10 shrink-0 items-center justify-between pl-2.5 pr-2"
        >
          <h1 className="text-[length:var(--fs-14)] font-medium text-[color:var(--text)]">
            {t('app.settings.title')}
          </h1>
          <button
            type="button"
            data-part="settings-search-button"
            aria-label={t('app.settings.search.placeholder')}
            title={t('app.settings.search.placeholder')}
            className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[var(--r-sm)] border-0 bg-transparent p-0 text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-muted)] hover:text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none [&_svg]:h-4 [&_svg]:w-4"
            onClick={() => {
              setSearchOpen(true)
            }}
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.75}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              focusable="false"
            >
              <circle cx="11" cy="11" r="6.4" />
              <path d="m15.8 15.8 4.5 4.5" />
            </svg>
          </button>
        </div>
      )}
      <div data-part="settings-nav-list" className="min-h-0 flex-1 overflow-y-auto px-2.5 pt-2 pb-2.5 select-none">
        {SETTINGS_GROUPS.map((group, groupIndex) => (
          <div key={group.id} data-part="settings-group" data-group={group.id}>
            {groupIndex > 0 && <div data-part="settings-nav-divider" aria-hidden="true" className="h-px bg-transparent" />}
            {group.labelKey !== undefined && (
              <div
                data-part="settings-nav-group-title"
                className="px-2.5 pt-2 pb-0.5 text-[length:var(--fs-12)] font-normal text-[color:var(--text-3)]"
              >
                {t(group.labelKey)}
              </div>
            )}
            <div className="flex flex-col gap-0.5">
              {group.sections.map((section) => (
                <NavItem key={section.id} section={section} active={section.id === activeSection} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </nav>
  )
}
