/*
 * The /store page (specs/web R130–R133 + R136, cards R10.22 / R10.23): a
 * Cherry-style master page — the aside's resource-type nav (全部 / MCP 服务器
 * / 技能 / 已安装, plus the /extensions link R105 keeps alive), and a right
 * column that is the catalog (search + category pills + card grid, E248 /
 * E249) or the installed list (E251). Search debounces 250ms into the query
 * string; the kind filter rides `kind`; categories filter client-side only.
 * The two dialogs — R132's detail/confirm and R136's store settings — mount
 * from here; `store.changed` on the global stream re-reads every query.
 *
 * Height chain (R118 ③ / R130): the route root is the one `page-scroll` in
 * its clip variant (`scroll={false}`); the aside and the right column are the
 * page's internal scrollers, so the document never grows a second scrollbar.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from '@tanstack/react-router'
import type { StoreEntry } from '@infinia/v2-protocol'

import { ContentColumn } from '../app/ContentColumn.js'
import type { EventStreamConnect } from '../chat/session/stream.js'
import { usePlatform } from '../platform/PlatformProvider.js'
import { InstalledList } from '../store/InstalledList.js'
import { StoreCatalog } from '../store/StoreCatalog.js'
import { StoreConfigDialog } from '../store/StoreConfigDialog.js'
import { StoreDetail, type StoreDetailRequest } from '../store/StoreDetail.js'
import { AllIcon, GearIcon, InstalledIcon, SearchIcon, ServerIcon, SkillIcon } from '../store/icons.js'
import {
  CATEGORY_KEYS,
  actionOf,
  filterByCategory,
  hasServers,
  hasSkills,
  kindOf,
  type CategoryFilter,
  type StoreNav,
} from '../store/model.js'
import { useStoreCatalog, useStoreChangedEvents, useStoreCounts, useStoreInstalled, useStoreUpdates } from '../store/queries.js'

export interface StorePageProps {
  /** Overrides the global-event transport (tests inject a fake pump). */
  connect?: EventStreamConnect | undefined
}

const ASIDE_CLASS = 'flex min-h-0 w-36 shrink-0 flex-col pt-1 lg:w-44'
const ASIDE_TITLE_CLASS = 'mb-3 px-3 text-xs text-[color:var(--text-3)]'
const ASIDE_OVERFLOW_CLASS = 'overflow-y-auto'

const NAV_BASE_CLASS =
  'flex h-9 w-full cursor-pointer items-center justify-start gap-2 rounded-xl px-3 text-sm transition-colors ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0'
const NAV_SELECTED_CLASS = 'bg-[color:var(--bg-muted)] text-[color:var(--text)] font-medium'
const NAV_IDLE_CLASS = 'text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)]'
const NAV_COUNT_CLASS = 'ml-auto text-xs font-normal text-[color:var(--text-3)]'

const RIGHT_CLASS = '@container flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto'

const SEARCH_CLASS =
  'flex h-10 min-w-0 flex-1 items-center gap-1.5 rounded-xl border border-[color:var(--border-strong)] px-3 ' +
  '[&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0 [&_svg]:text-[color:var(--text-3)]'
const SEARCH_INPUT_CLASS =
  'h-full min-w-0 flex-1 border-0 bg-transparent text-sm text-[color:var(--text)] outline-none placeholder:text-[color:var(--text-3)]'
const INSTALL_LOCAL_CLASS =
  'inline-flex h-10 flex-none cursor-pointer items-center rounded-xl border border-[color:var(--border-strong)] ' +
  'bg-[color:var(--bg)] px-3 text-[length:var(--fs-13)] text-[color:var(--text)] transition-colors ' +
  'hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'
const GEAR_CLASS =
  'inline-flex h-10 w-10 flex-none cursor-pointer items-center justify-center rounded-xl border ' +
  'border-[color:var(--border)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] ' +
  'hover:text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none ' +
  '[&_svg]:h-4 [&_svg]:w-4'

const CATEGORY_ROW_CLASS = 'flex flex-none items-center gap-1 py-3'
const CATEGORY_BASE_CLASS =
  'h-8 cursor-pointer rounded-full px-3 text-[length:var(--fs-13)] font-medium transition-colors ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'
const CATEGORY_SELECTED_CLASS = 'bg-[color:var(--bg-muted)] text-[color:var(--text)]'
const CATEGORY_IDLE_CLASS = 'text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)]'

/** The 250ms search debounce (E249). */
const SEARCH_DEBOUNCE_MS = 250

function initialNav(): StoreNav {
  const kind = new URLSearchParams(window.location.search).get('kind')
  return kind === 'skill' || kind === 'mcp' ? kind : 'all'
}

export function StorePage({ connect }: StorePageProps = {}): ReactNode {
  const { t, i18n } = useTranslation()
  const platform = usePlatform()
  // `?kind=skill|mcp` opens the store on that section (the skills page's
  // 在线搜索 entry, specs/web R89 〔2026-12-13 修订〕).
  const [nav, setNav] = useState<StoreNav>(initialNav())
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState<CategoryFilter>('all')
  const [detail, setDetail] = useState<StoreDetailRequest | null>(null)
  const [configOpen, setConfigOpen] = useState(false)

  // The debounced search: every keystroke restarts the timer; only settling
  // input reaches the query key (E249's 250ms step).
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput)
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      window.clearTimeout(timer)
    }
  }, [searchInput])

  const kind = kindOf(nav)
  const catalog = useStoreCatalog({ query: search, kind })
  const counts = useStoreCounts()
  const installedQuery = useStoreInstalled()
  const updatesQuery = useStoreUpdates()
  useStoreChangedEvents(connect)

  const installed = installedQuery.data?.items ?? []
  const updates = updatesQuery.data?.items ?? []
  const countItems = counts.data?.items ?? []
  const navCountOf = (key: StoreNav): number | null => {
    if (key === 'installed') return installedQuery.data !== undefined ? installed.length : null
    if (counts.data === undefined) return null
    if (key === 'all') return countItems.length
    if (key === 'mcp') return countItems.filter(hasServers).length
    return countItems.filter(hasSkills).length
  }

  const openDetail = (entry: StoreEntry): void => {
    setDetail({
      target: {
        kind: 'store',
        packageId: entry.id,
        version: entry.latest.version,
        entry,
        action: actionOf(entry, installed, updates),
      },
      confirmFirst: false,
    })
  }

  const openConfirm = (entry: StoreEntry): void => {
    setDetail({
      target: {
        kind: 'store',
        packageId: entry.id,
        version: entry.latest.version,
        entry,
        action: actionOf(entry, installed, updates),
      },
      confirmFirst: true,
    })
  }

  const openRowUpdate = (packageId: string): void => {
    // Installed rows only know the id — `latest` resolves the version and the
    // dialog builds its confirm panel from the returned preview (E251).
    setDetail({
      target: { kind: 'store', packageId, version: 'latest', entry: null, action: 'update' },
      confirmFirst: true,
    })
  }

  const pickLocalPackage = (): void => {
    // The desktop host owns the picker; a browser (or a cancelled dialog)
    // resolves null and nothing happens (R133).
    void platform.pickFilePath({ accept: ['.ipk'] }).then((path) => {
      if (path === null) return
      setDetail({ target: { kind: 'local', path }, confirmFirst: true })
    })
  }

  const navItems: ReadonlyArray<{ key: StoreNav; label: string; icon: ReactNode }> = [
    { key: 'all', label: t('app.store.nav.all'), icon: <AllIcon /> },
    { key: 'mcp', label: t('app.store.nav.mcp'), icon: <ServerIcon /> },
    { key: 'skill', label: t('app.store.nav.skill'), icon: <SkillIcon /> },
    { key: 'installed', label: t('app.store.nav.installed'), icon: <InstalledIcon /> },
  ]

  return (
    <ContentColumn data-part="page-scroll" data-page="page.store.title" width="fill" scroll={false}>
      <h1 className="text-[length:var(--fs-22)] font-semibold text-[color:var(--text)]">{t('app.nav.store')}</h1>
      <div data-part="store-layout" className="mt-5 flex min-h-0 w-full flex-1 gap-6">
        <aside data-part="store-aside" className={`${ASIDE_CLASS} ${ASIDE_OVERFLOW_CLASS}`}>
          <p className={ASIDE_TITLE_CLASS}>{t('app.store.resourceTypes')}</p>
          <div className="flex flex-col gap-0.5">
            {navItems.map((item) => {
              const selected = nav === item.key
              const count = navCountOf(item.key)
              return (
                <button
                  key={item.key}
                  type="button"
                  data-part="store-nav"
                  data-nav={item.key}
                  aria-pressed={selected}
                  onClick={() => setNav(item.key)}
                  className={`${NAV_BASE_CLASS} ${selected ? NAV_SELECTED_CLASS : NAV_IDLE_CLASS}`}
                >
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                  {count !== null ? <span className={NAV_COUNT_CLASS}>{count}</span> : null}
                </button>
              )
            })}
          </div>
          <Link
            to="/extensions"
            data-part="store-nav-extensions"
            className={`${NAV_BASE_CLASS} mt-3 ${NAV_IDLE_CLASS}`}
          >
            <AllIcon />
            <span className="truncate">{t('app.store.nav.extensions')}</span>
          </Link>
        </aside>
        <section data-part="store-main" className={RIGHT_CLASS}>
          {nav !== 'installed' ? (
            <>
              <div className="flex flex-none items-center gap-2">
                <div data-part="store-search" className={SEARCH_CLASS}>
                  <SearchIcon />
                  <input
                    type="search"
                    value={searchInput}
                    onChange={(event) => setSearchInput(event.target.value)}
                    placeholder={t('app.store.search.placeholder')}
                    aria-label={t('app.store.search.placeholder')}
                    className={SEARCH_INPUT_CLASS}
                  />
                </div>
                <button type="button" data-part="store-install-local" onClick={pickLocalPackage} className={INSTALL_LOCAL_CLASS}>
                  {t('app.store.installLocal')}
                </button>
                <button
                  type="button"
                  data-part="store-config"
                  aria-label={t('app.store.openSettings')}
                  onClick={() => setConfigOpen(true)}
                  className={GEAR_CLASS}
                >
                  <GearIcon />
                </button>
              </div>
              <div data-part="store-categories" className={CATEGORY_ROW_CLASS}>
                {CATEGORY_KEYS.map((key) => {
                  const selected = category === key
                  return (
                    <button
                      key={key}
                      type="button"
                      data-part="store-category"
                      data-category={key}
                      aria-pressed={selected}
                      onClick={() => setCategory(key)}
                      className={`${CATEGORY_BASE_CLASS} ${selected ? CATEGORY_SELECTED_CLASS : CATEGORY_IDLE_CLASS}`}
                    >
                      {t(`app.store.category.${key}`)}
                    </button>
                  )
                })}
              </div>
            </>
          ) : null}
          {nav === 'installed' ? (
            <InstalledList
              installed={installed}
              updates={updates}
              language={i18n.language}
              iconOf={(packageId) => countItems.find((entry) => entry.id === packageId)?.iconEmoji ?? null}
              onUpdate={(record) => openRowUpdate(record.packageId)}
              onBrowse={() => setNav('all')}
            />
          ) : (
            <StoreCatalog
              catalog={catalog}
              entries={filterByCategory(catalog.data?.items ?? [], category)}
              installed={installed}
              updates={updates}
              language={i18n.language}
              onOpen={openDetail}
              onAction={(entry) => openConfirm(entry)}
              onOpenSettings={() => setConfigOpen(true)}
              onRetry={() => void catalog.refetch()}
            />
          )}
        </section>
      </div>
      {detail !== null ? (
        <StoreDetail key={`${detail.target.kind}:${JSON.stringify(detail.target)}`} request={detail} onClosed={() => setDetail(null)} />
      ) : null}
      {configOpen ? <StoreConfigDialog onClose={() => setConfigOpen(false)} /> : null}
    </ContentColumn>
  )
}
