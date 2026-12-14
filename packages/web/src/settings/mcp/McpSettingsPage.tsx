/*
 * MCP servers settings page, list state (specs/web/SPEC.md R88, card U8;
 * Cherry Studio `McpServersList.tsx` + `McpServerCard.tsx` 2.2.6, AGPL-3.0,
 * rewritten for this project): a full-width single-column list — header row
 * (title, filter popover, collapsible search, the 添加 split button) over
 * server rows (status dot, name, version slot, transport badge, enable
 * switch). Selecting a row (or 快速创建) swaps the content area to the
 * detail page (McpServerDetail) — Cherry's two routes carried by the same
 * `?server=` deep-link seam. No in-page h1 (R85 convention).
 *
 * Saves, deletes and the enable switch patch the cached list (F4.5) so the
 * overview page (F4.6) reading the same key stays live. Selection is
 * controllable: the settings shell mirrors it into `?server=`; standalone
 * callers may omit both props and keep the state internal.
 */
import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { Api } from '@infinia/v2-client'
import type { McpServer, McpServerList } from '@infinia/v2-protocol'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Switch,
} from '@infinia/v2-ui'

import { ContentColumn } from '../../app/ContentColumn.js'
import { useOptionalApi } from '../../chat/session/api.js'
import { CollapsibleSearchBar } from '../CollapsibleSearchBar.js'
import { CheckIcon, ChevronDownIcon, FilterIcon, PlusIcon } from '../pageIcons.js'
import { McpServerDetail } from './McpServerDetail.js'
import { MCP_SERVERS_QUERY_KEY, mcpToolsQueryKey, useMcpServersQuery } from './queries.js'
import { statusDotClass, statusLabelKey, typeBadgeClass, typeBadgeLabelKey } from './status.js'

/** Selected entry: a server id, the draft form, or nothing. */
export type McpSelection = string | 'new' | null

export interface McpSettingsPageProps {
  /** Controlled selection; omitted keeps the state internal. */
  selectedId?: McpSelection | undefined
  /** Selection changes (row click, add, save, delete) reported here. */
  onSelect?: ((selection: McpSelection) => void) | undefined
  /** Api override for tests; defaults to the provider seam. */
  api?: Api | null | undefined
}

/** Row filter, Cherry `McpServerFilter`; `builtin` has no data source here. */
type McpListFilter = 'all' | 'enabled' | 'disabled' | 'stdio' | 'sse' | 'http' | 'builtin'

type McpFilterLabelKey =
  | 'app.mcp.filter.all'
  | 'app.mcp.filter.enabled'
  | 'app.mcp.filter.disabled'
  | 'app.mcp.filter.stdio'
  | 'app.mcp.filter.sse'
  | 'app.mcp.filter.http'
  | 'app.mcp.filter.builtin'

const FILTER_OPTIONS: readonly { value: McpListFilter; labelKey: McpFilterLabelKey }[] = [
  { value: 'all', labelKey: 'app.mcp.filter.all' },
  { value: 'enabled', labelKey: 'app.mcp.filter.enabled' },
  { value: 'disabled', labelKey: 'app.mcp.filter.disabled' },
  { value: 'stdio', labelKey: 'app.mcp.filter.stdio' },
  { value: 'sse', labelKey: 'app.mcp.filter.sse' },
  { value: 'http', labelKey: 'app.mcp.filter.http' },
  // R88: rendered like upstream but never matches — no installSource field.
  { value: 'builtin', labelKey: 'app.mcp.filter.builtin' },
]


const FILTER_TRIGGER_CLASS =
  'flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[var(--r-sm)] border-0 bg-transparent p-0 transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const FILTER_ITEM_CLASS =
  'flex h-8 cursor-pointer items-center gap-2 rounded-[var(--r-sm)] border-0 bg-transparent px-2.5 text-left text-[length:var(--fs-13)] text-[color:var(--text)] transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const ADD_BUTTON_CLASS =
  'flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-[var(--r-sm)] border-0 bg-[color:var(--accent)] px-2.5 text-[length:var(--fs-13)] font-medium text-[color:var(--text-on-accent)] transition-colors hover:opacity-90 focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

// R128 ② (card R9.4): rows sit in the 1024px content column — 8px side
// padding instead of the old page-level inset that used to keep them off
// the column edge.
const ROW_CLASS =
  'flex min-h-12 w-full cursor-pointer items-center gap-3 border-0 border-b border-b-[color:var(--border)] bg-transparent px-2 py-1.5 text-left transition-colors focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const NAME_CLASS = 'min-w-0 flex-1 truncate text-[length:var(--fs-14)] leading-5'

const VERSION_CLASS = 'hidden w-16 shrink-0 truncate text-right text-[length:var(--fs-14)] tabular-nums text-[color:var(--text-2)] min-[1180px]:block'

const BADGE_SLOT_CLASS = 'flex w-24 shrink-0 justify-end'

const BADGE_CLASS =
  'inline-flex h-5 max-w-full items-center rounded-[var(--r-sm)] border-0 px-2 text-[length:var(--fs-12)] leading-none'

export function McpSettingsPage(props: McpSettingsPageProps): ReactNode {
  const { t } = useTranslation()
  const contextApi = useOptionalApi()
  const api = props.api ?? contextApi
  const queryClient = useQueryClient()
  const serversQuery = useMcpServersQuery(api)
  const [internalSelected, setInternalSelected] = useState<McpSelection>(null)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<McpListFilter>('all')
  const [filterOpen, setFilterOpen] = useState(false)

  const selected: McpSelection = props.selectedId !== undefined ? props.selectedId : internalSelected
  const select = (next: McpSelection): void => {
    if (props.selectedId === undefined) setInternalSelected(next)
    props.onSelect?.(next)
  }

  const servers = serversQuery.data?.items ?? []
  const needle = search.trim().toLowerCase()
  const visible = useMemo(
    () =>
      servers.filter((server) => {
        if (filter === 'enabled' && !server.enabled) return false
        if (filter === 'disabled' && server.enabled) return false
        if (filter === 'stdio' && server.transport !== 'stdio') return false
        if (filter === 'sse' && server.transport !== 'sse') return false
        if (filter === 'http' && server.transport !== 'http') return false
        // No installSource field in this repo's protocol: nothing is builtin.
        if (filter === 'builtin') return false
        if (needle === '') return true
        const haystack = `${server.name} ${server.command ?? ''} ${server.url ?? ''}`.toLowerCase()
        return haystack.includes(needle)
      }),
    [servers, filter, needle],
  )

  const selectedServer = typeof selected === 'string' ? (servers.find((server) => server.id === selected) ?? null) : null
  const showDetail = selected !== null && (selected === 'new' || selectedServer !== null)

  /** Patches the cached list in place so the overview reads fresh data. */
  const putServer = (server: McpServer): void => {
    queryClient.setQueryData<McpServerList>(MCP_SERVERS_QUERY_KEY, (current) => {
      const items = current?.items ?? []
      const replaced = items.some((item) => item.id === server.id)
      const nextItems = replaced ? items.map((item) => (item.id === server.id ? server : item)) : [...items, server]
      return { items: nextItems, nextCursor: current?.nextCursor ?? null }
    })
  }

  const handleSaved = (server: McpServer): void => {
    putServer(server)
    void queryClient.invalidateQueries({ queryKey: mcpToolsQueryKey(server.id) })
    void queryClient.invalidateQueries({ queryKey: MCP_SERVERS_QUERY_KEY })
    select(server.id)
  }

  const handleDeleted = (id: string): void => {
    queryClient.setQueryData<McpServerList>(MCP_SERVERS_QUERY_KEY, (current) => ({
      items: (current?.items ?? []).filter((item) => item.id !== id),
      nextCursor: current?.nextCursor ?? null,
    }))
    void queryClient.invalidateQueries({ queryKey: MCP_SERVERS_QUERY_KEY })
    select(null)
  }

  /** Row enable switch: the immediate PATCH `{enabled}` from F4.5. */
  const toggleEnabled = (server: McpServer): void => {
    if (api === null) return
    const next = { ...server, enabled: !server.enabled }
    putServer(next)
    api.mcp.updateMcpServer(server.id, { enabled: next.enabled }).then(
      (updated) => {
        putServer(updated)
      },
      () => {
        putServer(server)
      },
    )
  }

  if (showDetail) {
    // R128 ② (card R9.4): the detail column (inside McpServerDetail) is the
    // section's one settings-column; this wrapper stays a plain layout box.
    return (
      <div data-page="settings-mcp" className="flex min-w-0 flex-1 flex-col">
        <McpServerDetail
          server={selected === 'new' ? null : selectedServer}
          api={api}
          onBack={() => {
            select(null)
          }}
          onSaved={handleSaved}
          onDeleted={handleDeleted}
          onEnabled={putServer}
        />
      </div>
    )
  }

  const hasHidden = servers.length > 0 && visible.length === 0

  return (
    // R128 ② (card R9.4): the shared 1024px content column frames the list
    // and clips; the server list keeps its own scroll region, so the column
    // itself does not scroll.
    <ContentColumn data-part="settings-column" data-page="settings-mcp" data-state="list" width="wide" scroll={false}>
      <div className="flex min-w-0 shrink-0 items-center justify-between gap-4 border-b border-[color:var(--border)] pb-3">
        <div className="flex min-w-0 items-center gap-1.5">
          {/* R101: no in-page title — the nav (and the shell's aria-label) say where we are. */}
          <Popover
            open={filterOpen}
            onOpenChange={(next) => {
              setFilterOpen(next)
            }}
          >
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label={t('app.mcp.page.filter')}
                title={t('app.mcp.page.filter')}
                data-part="list-filter"
                data-filter={filter}
                className={`${FILTER_TRIGGER_CLASS} ${filter === 'all' ? 'text-[color:var(--text-2)]' : 'text-[color:var(--accent)]'}`}
              >
                <FilterIcon />
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-auto min-w-36 p-1">
              <div className="flex flex-col gap-1">
                {FILTER_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    data-part="filter-option"
                    data-value={option.value}
                    onClick={() => {
                      setFilter(option.value)
                      setFilterOpen(false)
                    }}
                    className={FILTER_ITEM_CLASS}
                  >
                    <CheckIcon
                      className={`h-3.5 w-3.5 shrink-0 ${filter === option.value ? 'opacity-100' : 'opacity-0'}`}
                    />
                    {t(option.labelKey)}
                  </button>
                ))}
              </div>
            </PopoverContent>
          </Popover>
          <CollapsibleSearchBar
            value={search}
            onSearch={setSearch}
            placeholder={t('app.mcp.page.searchPlaceholder')}
            label={t('app.mcp.page.searchLabel')}
          />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" data-part="server-add" className={ADD_BUTTON_CLASS}>
                <PlusIcon className="h-3 w-3 shrink-0" />
                <span>{t('app.mcp.add.button')}</span>
                <ChevronDownIcon className="h-3 w-3 shrink-0" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-40">
              <DropdownMenuItem
                data-part="add-quick-create"
                onSelect={() => {
                  select('new')
                }}
              >
                {t('app.mcp.add.quickCreate')}
              </DropdownMenuItem>
              {/* R88: import/export have no routes here — rendered, not wired. */}
              <DropdownMenuItem disabled data-part="add-import-json">
                {t('app.mcp.add.importJson')}
              </DropdownMenuItem>
              <DropdownMenuItem disabled data-part="add-import-dxt">
                {t('app.mcp.add.importDxt')}
              </DropdownMenuItem>
              <DropdownMenuItem disabled data-part="add-import-mcpb">
                {t('app.mcp.add.importMcpb')}
              </DropdownMenuItem>
              <DropdownMenuItem disabled data-part="add-export-json">
                {t('app.mcp.add.exportJson')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col">
        {visible.length === 0 ? (
          <div data-part="list-empty" className="py-12">
            <EmptyState
              compact
              description={hasHidden ? t('app.mcp.list.noResults') : t('app.mcp.list.noServers')}
            />
          </div>
        ) : (
          <div role="list" data-part="server-list" className="overflow-y-auto">
            {visible.map((server) => (
              <div
                key={server.id}
                role="listitem"
                data-part="server-row"
                data-server-id={server.id}
                tabIndex={0}
                onKeyDown={(event) => {
                  if (event.target !== event.currentTarget) return
                  if (event.key === 'Enter') select(server.id)
                }}
                onClick={() => {
                  select(server.id)
                }}
                className={ROW_CLASS}
              >
                <span className="flex min-w-0 flex-1 items-center gap-2.5">
                  <span
                    role="img"
                    aria-label={t(statusLabelKey(server.status))}
                    data-part="server-status-dot"
                    data-status={server.status}
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass(server.status)}`}
                  />
                  <span
                    className={`${NAME_CLASS} ${server.enabled ? 'text-[color:var(--text)]' : 'text-[color:var(--text-2)]'}`}
                  >
                    {server.name}
                  </span>
                </span>
                <span data-part="server-version" className={VERSION_CLASS}>
                  —
                </span>
                <span className={BADGE_SLOT_CLASS}>
                  {server.transport === 'builtin' ? (
                    // S-07 R31 presentation (card R6.7 §5): the built-in badge.
                    <span
                      data-part="server-builtin-badge"
                      data-transport="builtin"
                      className={`${BADGE_CLASS} bg-[color:var(--bg-muted)] text-[color:var(--text-2)]`}
                    >
                      {t('app.chat.mcpApps.builtinBadge')}
                    </span>
                  ) : (
                    <span
                      data-part="server-type-badge"
                      data-transport={server.transport}
                      className={`${BADGE_CLASS} ${typeBadgeClass(server.transport)}`}
                    >
                      {t(typeBadgeLabelKey(server.transport))}
                    </span>
                  )}
                </span>
                <span
                  className="ml-auto flex shrink-0 items-center justify-end"
                  onClick={(event) => {
                    event.stopPropagation()
                  }}
                >
                  <Switch
                    size="xs"
                    checked={server.enabled}
                    aria-label={t('app.extensions.toggle.aria', { name: server.name })}
                    data-part="server-toggle"
                    data-enabled={server.enabled ? 'true' : 'false'}
                    disabled={api === null}
                    onCheckedChange={() => {
                      toggleEnabled(server)
                    }}
                    className="data-[state=checked]:bg-[color:var(--success)]"
                  />
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </ContentColumn>
  )
}
