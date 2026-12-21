/*
 * The /tools page (specs/web R124 ②–⑤, card U21, E239 — layout per the
 * approved mockup the tools mockup (archived outside the repository)): a Cherry-style master-detail
 * inside the main window shell. The 56px head carries the title, a pill
 * search and the 管理 MCP link; below one hairline the body splits into a
 * 272px rail of tool rows (one per (serverId, resourceUri) App entry on the
 * enabled servers, each column scrolling on its own) and the stage that
 * mounts the picked App's launcher AppCard (autoOpen — no conversation, no
 * viewport wait). One App runs at a time; picking another row remounts the
 * card from a fresh key; closing it shows the centred placeholder. The page
 * owns its own McpApps provider value: there is no session here, so the
 * draft seam writes to the new-session draft (ChatPage's null-session shape).
 *
 * R124 ③④〔2026-12-12 修订 · 卡 R9.7 / 用户缺陷「工具界面点击后要加载很久才能出现可用工具」〕:
 * the rail waits for no single server. It shows「正在加载…」only until the
 * first App is listed, then the rows grow as the remaining listings arrive,
 * and a server whose listing failed costs its rows and gets one muted line
 * under the list. The default selection is made the moment the first App is
 * listed and never moves afterwards.
 *
 * Height chain (R118 ③): the route root is this PageScroll in the `clip`
 * variant (the rail and the stage are the page's internal scrollers — the
 * page itself must never grow a second document scroller) with `flex
 * flex-col`, exactly like the chat routes; the shell gives the page a
 * bounded height, the head is flex-none and the body takes `flex-1 min-h-0`.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Link } from '@tanstack/react-router'

import { PageScroll } from '../app/PageScroll.js'
import { AppCard } from '../chat/mcp-apps/AppCard.js'
import { McpAppsProvider, type McpAppsContextValue } from '../chat/mcp-apps/context.js'
import { useMcpAppEntriesOf } from '../chat/mcp-apps/launcher.js'
import type { McpAppMenuEntry } from '../chat/mcp-apps/menu.js'
import { useApi } from '../chat/session/api.js'
import { NEW_SESSION_DRAFT_ID, useDraftStore } from '../chat/session/draftStore.js'
import { usePlatform } from '../platform/PlatformProvider.js'

/** One selected App: the entry's (serverId, resourceUri) plus a fresh mount key. */
interface Selection {
  readonly serverId: string
  readonly resourceUri: string
  /** Fresh per pick so every open remounts the card from scratch. */
  readonly key: string
}

let selectionSeq = 0

const HEAD_CLASS = 'flex h-14 flex-none items-center gap-3 px-5'

const TITLE_CLASS = 'text-[15px] font-semibold text-[color:var(--text)]'

const SEARCH_CLASS =
  'flex h-[30px] w-60 flex-none items-center gap-1.5 rounded-full border ' +
  'border-[color:var(--border-strong)] px-2.5 text-[color:var(--text-3)]'

const SEARCH_INPUT_CLASS =
  'h-full min-w-0 flex-1 border-0 bg-transparent text-[length:var(--fs-13)] ' +
  'text-[color:var(--text)] outline-none placeholder:text-[color:var(--text-3)]'

const MANAGE_CLASS =
  'ml-auto inline-flex h-7 flex-none items-center rounded-[var(--r-sm)] border ' +
  'border-[color:var(--border-strong)] bg-[color:var(--bg)] px-3 text-[length:var(--fs-13)] ' +
  'text-[color:var(--text)] hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] ' +
  'focus-visible:outline-none'

const BODY_CLASS = 'flex min-h-0 flex-1 border-t border-[color:var(--border)]'

const RAIL_CLASS =
  'w-[272px] flex-none overflow-y-auto border-r border-[color:var(--border)] p-2.5'

const STAGE_CLASS = 'flex min-w-0 flex-1 flex-col overflow-y-auto px-4 pb-4 pt-2.5'

const CAPTION_CLASS =
  'px-2 pb-1.5 pt-1 text-[length:var(--fs-12)] text-[color:var(--text-3)]'

const RAIL_NOTE_CLASS = 'px-2 py-1 text-[length:var(--fs-13)] text-[color:var(--text-3)]'

const UNLISTED_CLASS = 'px-2 pt-1.5 text-[length:var(--fs-12)] leading-5 text-[color:var(--text-3)]'

// specs/qrsync R17: on the tools page the App card may grow to fill the stage
// — its height ceiling is the stage area, i.e. the viewport minus the 56px
// head and the card's own header band, floored so a shrunken window never
// collapses the card. In chat the card keeps its [80, 640] clamp (R25).
const HEAD_HEIGHT_PX = 56
const CARD_CHROME_PX = 40
const STAGE_MAX_FLOOR_PX = 320

/** The tools page's App card height ceiling for a given viewport height. */
export function stageMaxHeightOf(viewportHeight: number): number {
  return Math.max(STAGE_MAX_FLOOR_PX, viewportHeight - HEAD_HEIGHT_PX - CARD_CHROME_PX)
}

const ROW_CLASS =
  'flex h-[46px] w-full cursor-pointer items-center gap-2.5 rounded-[var(--r-sm)] px-2 ' +
  'text-left focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const ROW_SELECTED_CLASS = 'bg-[color:var(--bg-hover)]'

const ROW_ICON_CLASS =
  'grid h-7 w-7 flex-none place-items-center rounded-[var(--r-sm)] text-[length:var(--fs-12)] ' +
  'font-semibold [font-family:var(--mono)]'

const ROW_NAME_CLASS =
  'block truncate text-[length:var(--fs-13)] font-medium text-[color:var(--text)]'

const ROW_SUBLINE_CLASS = 'block truncate text-[length:var(--fs-12)] text-[color:var(--text-3)]'

const TAG_CLASS =
  'flex-none rounded-full bg-[color:var(--bg-muted)] px-[7px] text-[11px] leading-[18px] ' +
  'text-[color:var(--text-2)]'

/**
 * Resident Apps that take the whole stage from the start (AppCard `fill`):
 * the ones whose surface is a work area — the Offline Transfer player and the
 * Email Center's tabs — rather than a short form like the Excel wizard, which
 * keeps growing with its content.
 */
const STAGE_FILL_SERVERS: ReadonlySet<string> = new Set(['qrsync', 'email', 'learning'])

/** Row icon tone by transport (R124 ③): builtin accent, stdio violet, http/sse info. */
function iconToneOf(transport: McpAppMenuEntry['transport']): string {
  if (transport === 'builtin') return 'bg-[color:var(--accent-soft)] text-[color:var(--accent)]'
  if (transport === 'stdio') return 'bg-[color:var(--violet-soft)] text-[color:var(--violet)]'
  return 'bg-[color:var(--info-soft)] text-[color:var(--info)]'
}

/** The row's subline: builtin shows the localized tool count, others the server. */
function sublineOf(entry: McpAppMenuEntry, t: TFunction): string {
  if (entry.transport === 'builtin') return t('page.tools.builtinTools', { n: entry.toolCount ?? 0 })
  return `${entry.serverName ?? entry.serverId} · ${entry.transport ?? ''}`
}

/** A small stroke magnifier drawn like the nav rail icons (24x24, currentColor). */
function SearchIcon(): ReactNode {
  return (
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
      className="h-4 w-4 flex-none"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  )
}

export function ToolsPage(): ReactNode {
  const { t } = useTranslation()
  const api = useApi()
  const platform = usePlatform()
  const setDraft = useDraftStore((state) => state.setDraft)
  const { entries, loading, unlisted } = useMcpAppEntriesOf(api)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Selection | null>(null)
  // R17: the stage's height as the mounted App card's ceiling; follows the window.
  const [stageMax, setStageMax] = useState(() => stageMaxHeightOf(window.innerHeight))
  useEffect(() => {
    const onResize = (): void => setStageMax(stageMaxHeightOf(window.innerHeight))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  // Auto-select is a one-shot of "entering the page": the first moment an App
  // is listed (R124 ③: the rail no longer waits for every server, so this can
  // be long before the slowest listing settles). Afterwards a closed card
  // keeps the placeholder (E239's close step), so it must not fire again, and
  // a server that lists later never moves the selection (R124 ④).
  const bootstrappedRef = useRef(false)

  const query = search.toLowerCase()
  const visible =
    query === ''
      ? entries
      : entries.filter(
          (entry) =>
            entry.label.toLowerCase().includes(query) ||
            (entry.serverName ?? entry.serverId).toLowerCase().includes(query),
        )

  useEffect(() => {
    if (loading || bootstrappedRef.current) return
    bootstrappedRef.current = true
    const first = entries[0]
    if (query === '' && selected === null && first !== undefined) {
      selectionSeq += 1
      setSelected({ serverId: first.serverId, resourceUri: first.resourceUri, key: `t_${selectionSeq}` })
    }
  }, [loading, entries, query, selected])

  // A selection filtered out by the search or gone from the listings clears.
  useEffect(() => {
    if (selected === null) return
    const stillThere = visible.some(
      (entry) => entry.serverId === selected.serverId && entry.resourceUri === selected.resourceUri,
    )
    if (!stillThere) setSelected(null)
  }, [visible, selected])

  const value = useMemo<McpAppsContextValue>(
    () => ({
      sessionId: null,
      api,
      platform,
      draftKey: NEW_SESSION_DRAFT_ID,
      setDraft,
      openExternal: (url: string) => platform.openExternal(url),
    }),
    [api, platform, setDraft],
  )

  const selectEntry = (entry: { serverId: string; resourceUri: string }): void => {
    selectionSeq += 1
    setSelected({ serverId: entry.serverId, resourceUri: entry.resourceUri, key: `t_${selectionSeq}` })
  }

  const appRootRef = (el: HTMLDivElement | null): void => {
    el?.scrollIntoView({ block: 'nearest' })
  }

  // The search box belongs to the head unless the settled list has no Apps at
  // all (E239's last step); while loading the entries are simply unknown.
  const settledEmpty = !loading && entries.length === 0

  // R124 ③: the servers whose listing failed — one muted line under the list,
  // naming them on hover; the list itself is never held back for them.
  const renderUnlistedNote = (): ReactNode =>
    unlisted.length === 0 ? null : (
      <p data-part="tools-unlisted" title={unlisted.join(', ')} className={UNLISTED_CLASS}>
        {t('page.tools.unlisted', { n: unlisted.length })}
      </p>
    )

  const renderRail = (): ReactNode => {
    if (loading) {
      return (
        <p data-part="tools-loading" className={RAIL_NOTE_CLASS}>
          {t('app.chat.mcpApps.loading')}
        </p>
      )
    }
    if (entries.length === 0) {
      return (
        <>
          <p data-part="tools-empty" className={RAIL_NOTE_CLASS}>
            {t('page.tools.empty')}
          </p>
          {renderUnlistedNote()}
        </>
      )
    }
    return (
      <>
        <p data-part="tools-count" className={CAPTION_CLASS}>
          {t('page.tools.list', { n: visible.length })}
        </p>
        {visible.length === 0 ? (
          <p data-part="tools-no-match" className={RAIL_NOTE_CLASS}>
            {t('page.tools.noMatch')}
          </p>
        ) : (
          <div role="listbox" aria-label={t('page.tools.title')}>
            {visible.map((entry) => {
              const isSelected =
                selected !== null &&
                selected.serverId === entry.serverId &&
                selected.resourceUri === entry.resourceUri
              return (
                <button
                  key={`${entry.serverId}:${entry.resourceUri}`}
                  type="button"
                  role="option"
                  data-part="tool-row"
                  data-server-id={entry.serverId}
                  data-resource-uri={entry.resourceUri}
                  aria-selected={isSelected}
                  className={[ROW_CLASS, isSelected ? ROW_SELECTED_CLASS : ''].join(' ')}
                  onClick={() => selectEntry(entry)}
                >
                  <span aria-hidden="true" className={`${ROW_ICON_CLASS} ${iconToneOf(entry.transport)}`}>
                    ▣
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={ROW_NAME_CLASS}>{entry.label}</span>
                    <span className={ROW_SUBLINE_CLASS}>{sublineOf(entry, t)}</span>
                  </span>
                  {entry.transport === 'builtin' ? (
                    <span className={TAG_CLASS}>{t('page.tools.builtin')}</span>
                  ) : null}
                </button>
              )
            })}
          </div>
        )}
        {renderUnlistedNote()}
      </>
    )
  }

  return (
    <PageScroll as="main" clip data-page="page.tools.title" className="flex flex-col">
      <header className={HEAD_CLASS}>
        <h1 className={TITLE_CLASS}>{t('page.tools.title')}</h1>
        {!settledEmpty ? (
          <div data-part="tools-search" className={SEARCH_CLASS}>
            <SearchIcon />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('page.tools.search')}
              aria-label={t('page.tools.search')}
              className={SEARCH_INPUT_CLASS}
            />
          </div>
        ) : null}
        <Link to="/settings/$section" params={{ section: 'mcp' }} data-part="tools-manage" className={MANAGE_CLASS}>
          {t('page.tools.manage')}
        </Link>
      </header>
      <div className={BODY_CLASS}>
        <aside className={RAIL_CLASS}>{renderRail()}</aside>
        <section className={STAGE_CLASS}>
          {selected !== null ? (
            <div data-part="tool-app" key={selected.key} ref={appRootRef} className="w-full">
              <McpAppsProvider value={value}>
                <AppCard
                  serverId={selected.serverId}
                  resourceUri={selected.resourceUri}
                  autoOpen
                  registryKey={`tools:${selected.key}`}
                  maxHeightPx={stageMax}
                  fill={STAGE_FILL_SERVERS.has(selected.serverId)}
                  onClosed={() => {
                    setSelected((current) => (current !== null && current.key === selected.key ? null : current))
                  }}
                />
              </McpAppsProvider>
            </div>
          ) : (
            <div data-part="tools-placeholder" className="flex min-h-0 flex-1 items-center justify-center">
              <p className="text-[length:var(--fs-13)] text-[color:var(--text-3)]">{t('page.tools.placeholder')}</p>
            </div>
          )}
        </section>
      </div>
    </PageScroll>
  )
}
