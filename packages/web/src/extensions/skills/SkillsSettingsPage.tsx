/*
 * Skills settings page, list state (specs/web/SPEC.md R89, card U8; Cherry
 * Studio `SkillsSettings.tsx` + `ResourceGrid.tsx` settings variant +
 * `ResourceCards.tsx` 2.2.6, AGPL-3.0, rewritten for this project): the
 * header row (title, all/system/built-in scope tabs, gear, filter, collapsible
 * search, the 添加技能 split button) over a single-column bordered container
 * of skill rows (icon, name, source badge, description, try-now, enable
 * switch, overflow menu). Selecting a row swaps to the detail (SkillDetail) —
 * Cherry's `/settings/skills/$skillId` route carried by page state. No
 * in-page h1 (R85 convention). Toggles ride the optimistic PATCH from F4.6.
 */
import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { Api } from '@infinia/v2-client'
import type { Skill, SkillList, SkillSource } from '@infinia/v2-protocol'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  SegmentedControl,
  Switch,
} from '@infinia/v2-ui'
import { useTranslation } from 'react-i18next'

import { ContentColumn } from '../../app/ContentColumn.js'
import { useOptionalApi } from '../../chat/session/api.js'
import { SETTINGS_ICONS } from '../../settings/navIcons.js'
import { CollapsibleSearchBar } from '../../settings/CollapsibleSearchBar.js'
import {
  ChevronDownIcon,
  FilterIcon,
  GearIcon,
  MoreIcon,
  PlayIcon,
  PlusIcon,
} from '../../settings/pageIcons.js'
import { SKILLS_QUERY_KEY, useSkillsQuery } from '../queries.js'
import { SkillDetail } from './SkillDetail.js'
import { SkillDialogs } from './SkillDialogs.js'
import { useSkillActions } from './skillActions.js'
import { useSkillUninstall } from './useSkillUninstall.js'

export interface SkillsSettingsPageProps {
  /** Api override for tests; defaults to the provider seam. */
  api?: Api | null | undefined
}

/** Scope tab; 系统 maps to the local sources, 内置 to the builtin source. */
type SkillScope = 'all' | 'system' | 'builtin'


const ADD_BUTTON_CLASS =
  'flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-[var(--r-sm)] border-0 bg-[color:var(--accent)] px-2.5 text-[length:var(--fs-13)] font-medium text-[color:var(--text-on-accent)] transition-colors hover:opacity-90 focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const QUIET_BUTTON_CLASS =
  'flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[var(--r-sm)] border-0 bg-transparent p-0 text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'

const ROW_CLASS =
  'group flex cursor-pointer items-center gap-3 border-0 border-b border-b-[color:var(--border)] bg-transparent px-4 py-4 text-left transition-colors last:border-b-0 hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const TRY_BUTTON_CLASS =
  'flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-[var(--r-sm)] border-0 bg-transparent px-2 text-[length:var(--fs-13)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'

const SOURCE_BADGE_CLASS =
  'inline-flex h-5 max-w-full shrink-0 items-center rounded-[var(--r-sm)] border border-[color:var(--border)] bg-transparent px-1.5 text-[length:var(--fs-12)] font-normal leading-none text-[color:var(--text-2)]'

export function sourceBadgeLabelKey(source: SkillSource): 'app.extensions.source.builtin' | 'app.extensions.source.user' | 'app.extensions.source.project' {
  switch (source) {
    case 'builtin':
      return 'app.extensions.source.builtin'
    case 'project':
      return 'app.extensions.source.project'
    default:
      return 'app.extensions.source.user'
  }
}

export function SkillsSettingsPage(props: SkillsSettingsPageProps): ReactNode {
  const { t } = useTranslation()
  const contextApi = useOptionalApi()
  const api = props.api ?? contextApi
  const queryClient = useQueryClient()
  const skillsQuery = useSkillsQuery(api)
  const [scope, setScope] = useState<SkillScope>('all')
  const [enabledOnly, setEnabledOnly] = useState(false)
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [dialog, setDialog] = useState<'discover' | 'export' | null>(null)
  // specs/web R89 〔2026-12-13 修订〕: the import / discover / export / try actions.
  const actions = useSkillActions(api)

  const skills = skillsQuery.data?.items ?? []
  const needle = search.trim().toLowerCase()
  const visible = useMemo(
    () =>
      skills.filter((skill) => {
        if (enabledOnly && !skill.enabled) return false
        if (scope === 'builtin' && skill.source !== 'builtin') return false
        // Cherry's system scope maps onto the local sources here (R89).
        if (scope === 'system' && skill.source === 'builtin') return false
        if (needle === '') return true
        return (
          skill.name.toLowerCase().includes(needle) || skill.description.toLowerCase().includes(needle)
        )
      }),
    [skills, scope, enabledOnly, needle],
  )

  const selected = skills.find((skill) => skill.id === selectedId) ?? null

  /** Optimistic enable toggle (F4.6): patch the cache, roll back on failure. */
  const toggleSkill = (skill: Skill): void => {
    if (api === null) return
    const next = { ...skill, enabled: !skill.enabled }
    const previous = queryClient.getQueryData<SkillList>(SKILLS_QUERY_KEY)
    queryClient.setQueryData<SkillList>(SKILLS_QUERY_KEY, (current) =>
      current === undefined
        ? current
        : { ...current, items: current.items.map((item) => (item.id === skill.id ? next : item)) },
    )
    api.skills.updateSkill(skill.id, { enabled: next.enabled }).then(
      (updated) => {
        queryClient.setQueryData<SkillList>(SKILLS_QUERY_KEY, (current) =>
          current === undefined
            ? current
            : { ...current, items: current.items.map((item) => (item.id === updated.id ? updated : item)) },
        )
      },
      () => {
        if (previous !== undefined) queryClient.setQueryData(SKILLS_QUERY_KEY, previous)
      },
    )
  }

  const afterUninstall = (skillId: string): void => {
    queryClient.setQueryData<SkillList>(SKILLS_QUERY_KEY, (current) =>
      current === undefined
        ? current
        : { ...current, items: current.items.filter((item) => item.id !== skillId) },
    )
    void queryClient.invalidateQueries({ queryKey: SKILLS_QUERY_KEY })
    setSelectedId(null)
  }

  const uninstall = useSkillUninstall({ api, onUninstalled: afterUninstall })

  if (selected !== null) {
    // R128 ② (card R9.4): the detail state's body is the shared content
    // column (768px); it clips and owns the padding.
    return (
      <>
        <ContentColumn data-part="settings-column" data-page="settings-skills" data-state="detail" width="form" scroll={false}>
          <SkillDetail
            skill={selected}
            api={api}
            onBack={() => setSelectedId(null)}
            onUninstalled={afterUninstall}
            onExport={() => setDialog('export')}
          />
        </ContentColumn>
        <SkillDialogs api={api} dialog={dialog} onClose={() => setDialog(null)} />
      </>
    )
  }

  const TypeIcon = SETTINGS_ICONS.skills
  const hasHidden = skills.length > 0 && visible.length === 0

  return (
    // R128 ② (card R9.4): the list state's body is the shared 1024px content
    // column; it clips and owns the padding.
    <ContentColumn data-part="settings-column" data-page="settings-skills" data-state="list" width="wide" scroll={false}>
      <div className="flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-4 border-b border-[color:var(--border)] pb-3">
        <div className="flex min-w-0 items-center gap-1.5">
          {/* R101: no in-page title — the scope tabs lead the row instead. */}
          <span className="shrink-0">
            <SegmentedControl<SkillScope>
              value={scope}
              onValueChange={setScope}
              size="sm"
              aria-label={t('app.settings.section.skills')}
              options={[
                { value: 'all', label: t('app.skills.tab.all') },
                { value: 'system', label: t('app.skills.tab.system') },
                { value: 'builtin', label: t('app.skills.tab.builtin') },
              ]}
            />
          </span>
        </div>
        <div className="flex min-w-0 shrink-0 items-center justify-end gap-1.5">
          {/* Desktop only — exporting needs a folder picker (specs/skills R16). */}
          {actions.desktop ? (
            <button
              type="button"
              aria-label={t('app.skills.settings')}
              title={t('app.skills.settings')}
              data-part="skills-settings"
              className={QUIET_BUTTON_CLASS}
              onClick={() => setDialog('export')}
            >
              <GearIcon />
            </button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t('app.skills.filterLabel')}
                title={t('app.skills.filterLabel')}
                data-part="skills-filter"
                className={`${QUIET_BUTTON_CLASS} ${enabledOnly ? 'text-[color:var(--accent)]' : ''}`}
              >
                <FilterIcon />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-44">
              <DropdownMenuCheckboxItem
                checked={enabledOnly}
                onCheckedChange={(next) => {
                  setEnabledOnly(next === true)
                }}
                data-part="skills-filter-enabled-only"
              >
                {t('app.skills.enabledOnly')}
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <CollapsibleSearchBar
            value={search}
            onSearch={setSearch}
            placeholder={t('app.skills.searchPlaceholder')}
            label={t('app.skills.searchLabel')}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" data-part="skill-add" className={ADD_BUTTON_CLASS}>
                <PlusIcon className="h-3 w-3 shrink-0" />
                <span>{t('app.skills.add')}</span>
                <ChevronDownIcon className="h-3 w-3 shrink-0" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-40">
              <DropdownMenuItem data-part="add-with-agent" onSelect={actions.createWithAgent}>
                {t('app.skills.add.createWithAgent')}
              </DropdownMenuItem>
              <DropdownMenuItem data-part="add-online-search" onSelect={actions.onlineSearch}>
                {t('app.skills.add.onlineSearch')}
              </DropdownMenuItem>
              {/* Desktop only — both pick or read local folders (specs/skills R14/R15). */}
              {actions.desktop ? (
                <>
                  <DropdownMenuItem data-part="add-system-search" onSelect={() => setDialog('discover')}>
                    {t('app.skills.add.systemSearch')}
                  </DropdownMenuItem>
                  <DropdownMenuItem data-part="add-local-import" onSelect={actions.importLocal}>
                    {t('app.skills.add.localImport')}
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* R128 ② (card R9.4): the rows list below is the state's scroll
          region (min-h-0 flex-1 overflow-y-auto) so the column only clips —
          same shape as the MCP server list. */}
      <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col pt-4">
        {visible.length === 0 ? (
          <div data-part="skills-empty" className="py-14">
            {hasHidden ? (
              <EmptyState
                compact
                title={t('app.skills.empty.noMatchTitle')}
                description={t('app.skills.empty.noMatchDescription')}
              />
            ) : (
              <EmptyState
                compact
                title={t('app.skills.empty.title')}
                {...(needle === '' && !enabledOnly && scope === 'all'
                  ? { description: t('app.skills.empty.description') }
                  : {})}
              />
            )}
          </div>
        ) : (
          <div
            role="list"
            data-part="skill-list"
            className="min-h-0 w-full flex-1 overflow-y-auto rounded-[var(--r-md)] border border-[color:var(--border)]"
          >
            {visible.map((skill) => (
              <div
                key={skill.id}
                role="listitem"
                data-part="skill-row"
                data-skill-id={skill.id}
                data-source={skill.source}
                tabIndex={0}
                onKeyDown={(event) => {
                  if (event.target !== event.currentTarget) return
                  if (event.key === 'Enter') setSelectedId(skill.id)
                }}
                onClick={() => {
                  setSelectedId(skill.id)
                }}
                className={ROW_CLASS}
              >
                <span
                  aria-hidden="true"
                  data-part="skill-icon"
                  className="flex size-8 shrink-0 items-center justify-center rounded-[var(--r-sm)] bg-[color:var(--bg-muted)] text-[color:var(--text-2)] [&_svg]:h-[18px] [&_svg]:w-[18px]"
                >
                  <TypeIcon />
                </span>
                <span className="min-w-0 flex-1">
                  <span data-part="skill-name" className="block truncate text-[length:var(--fs-14)] leading-5 font-medium text-[color:var(--text)]">
                    {skill.name}
                  </span>
                  <span
                    data-part="skill-description"
                    className="mt-0.5 block min-h-4 truncate text-[length:var(--fs-12)] leading-4 text-[color:var(--text-2)]"
                  >
                    {skill.description}
                  </span>
                </span>
                <span data-part="skill-source" className={SOURCE_BADGE_CLASS}>
                  {t(sourceBadgeLabelKey(skill.source))}
                </span>
                <span
                  className="flex shrink-0 items-center gap-2"
                  onClick={(event) => {
                    event.stopPropagation()
                  }}
                >
                  <button
                    type="button"
                    data-part="skill-try"
                    className={TRY_BUTTON_CLASS}
                    onClick={(event) => {
                      event.stopPropagation()
                      actions.trySkill(skill)
                    }}
                  >
                    <PlayIcon className="h-3 w-3" />
                    {t('app.skills.tryNow')}
                  </button>
                  <Switch
                    size="sm"
                    checked={skill.enabled}
                    aria-label={t('app.skills.toggleAria', { name: skill.name })}
                    data-part="skill-toggle"
                    data-enabled={skill.enabled ? 'true' : 'false'}
                    disabled={api === null}
                    onCheckedChange={() => {
                      toggleSkill(skill)
                    }}
                    className="data-[state=checked]:bg-[color:var(--success)]"
                  />
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        aria-label={t('app.common.more')}
                        data-part="skill-menu"
                        className={`${QUIET_BUTTON_CLASS} w-5`}
                      >
                        <MoreIcon className="h-4 w-4" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-36">
                      {actions.desktop ? (
                        <DropdownMenuItem data-part="skill-open-folder" onSelect={() => actions.openFolder(skill)}>
                          {t('app.skills.detail.openFolder')}
                        </DropdownMenuItem>
                      ) : null}
                      <DropdownMenuItem
                        variant="destructive"
                        data-part="skill-uninstall"
                        onSelect={() => {
                          uninstall(skill)
                        }}
                      >
                        {t('app.extensions.skill.uninstall')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
      <SkillDialogs api={api} dialog={dialog} onClose={() => setDialog(null)} />
    </ContentColumn>
  )
}
