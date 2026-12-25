/*
 * Log viewer (F4.11, design logs-light.png): the single current log file
 * (infinia.jsonl, R21) behind a kept-for-later selector, the 全部/错误/警告
 * filter hitting GET /logs?level= (warn includes error, R24), follow-tail
 * (auto-scrolls to the newest entry and pauses when the user scrolls up),
 * copy via Platform, the line/truncation hint and — desktop only — 打开所在
 * 文件夹 through revealInFolder on <dataDir>/logs (R22). Entries arrive
 * newest-first and are shown oldest-first so the tail is at the bottom.
 */
import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import type { Api, ApiError } from '@infinia/v2-client'
import type { LogEntry } from '@infinia/v2-protocol'
import { useToast } from '@infinia/v2-ui'

import { ContentColumn } from '../app/ContentColumn.js'
import { useOptionalApi } from '../chat/session/api.js'
import { usePlatform } from '../platform/PlatformProvider.js'
import { ACTION_BUTTON_CLASS } from './controls.js'
import { useSystemSettings } from './queries.js'

type LevelFilter = 'all' | 'warn' | 'error'

/** Server `level=` value of a filter (R24: omitted = everything). */
export function levelParamOf(filter: LevelFilter): string | undefined {
  return filter === 'all' ? undefined : filter
}

const PAGE_SIZE = 200
const MAX_PAGES = 3
const DISPLAY_CAP = 500
const FOLLOW_PAUSE_GAP = 24

/** The only file the current contract serves (R21) — kept as a selector. */
const LOG_FILES = ['infinia.jsonl'] as const

export interface LogsPageData {
  /** Oldest-first display order, capped at the last DISPLAY_CAP entries. */
  visible: LogEntry[]
  fetched: number
  /** True when the whole file was read (no cursor left). */
  exhausted: boolean
}

async function fetchAllPages(api: Api, level: string | undefined, signal: AbortSignal | undefined): Promise<LogsPageData> {
  const items: LogEntry[] = []
  let cursor: string | null = null
  let exhausted = false
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await api.system.listLogs({ level, cursor: cursor ?? undefined, limit: PAGE_SIZE }, { signal })
    items.push(...result.items)
    cursor = result.nextCursor
    if (cursor === null) {
      exhausted = true
      break
    }
  }
  const oldestFirst = [...items].reverse()
  return {
    visible: items.length > DISPLAY_CAP ? oldestFirst.slice(items.length - DISPLAY_CAP) : oldestFirst,
    fetched: items.length,
    exhausted,
  }
}

/** `HH:MM:SS.mmm` of an ISO timestamp (shown left of every row). */
export function formatLogTime(ts: string): string {
  const date = new Date(ts)
  if (Number.isNaN(date.getTime())) return ts
  const pad = (value: number, width = 2): string => String(value).padStart(width, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
}

/** One rendered line: `14:02:11.608 INFO  [provider] …` (log-light.png). */
export function formatLogLine(entry: LogEntry): string {
  const level = entry.level.toUpperCase()
  return `${formatLogTime(entry.ts)} ${level.padEnd(5)} [${entry.scope}] ${entry.message}`
}

const LEVEL_CLASS: Record<string, string> = {
  debug: 'text-[color:var(--text-3)]',
  info: 'text-[color:var(--info)]',
  warn: 'text-[color:var(--accent)]',
  error: 'text-[color:var(--danger)]',
}

export function LogsPage(): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const api = useOptionalApi()
  const platform = usePlatform()
  const system = useSystemSettings(api)
  const [filter, setFilter] = useState<LevelFilter>('all')
  const [file, setFile] = useState<string>(LOG_FILES[0]!)
  const [follow, setFollow] = useState(true)
  const scrollRef = useRef<HTMLDivElement | null>(null)

  const query = useQuery<LogsPageData, ApiError>({
    queryKey: ['logs', filter],
    queryFn: ({ signal }) => {
      if (api === null) throw new Error('LogsPage requires an ApiProvider above the component.')
      return fetchAllPages(api, levelParamOf(filter), signal)
    },
    enabled: api !== null,
    retry: false,
    // The page has a follow switch: a stationary viewer still sees new lines.
    refetchInterval: 3000,
  })

  const visible = query.data?.visible ?? []
  const fetched = query.data?.fetched ?? 0
  const exhausted = query.data?.exhausted ?? true

  // Follow tail: pin the view to the newest entry while the user has not
  // scrolled up (paused by the onScroll handler below).
  useEffect(() => {
    const el = scrollRef.current
    if (el === null || !follow) return
    el.scrollTop = el.scrollHeight
  }, [follow, visible.length])

  const onScroll = (): void => {
    const el = scrollRef.current
    if (el === null) return
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight
    if (gap > FOLLOW_PAUSE_GAP && follow) {
      setFollow(false)
    } else if (gap <= FOLLOW_PAUSE_GAP && !follow) {
      setFollow(true)
    }
  }

  const copyAll = (): void => {
    platform
      .copyText(visible.map(formatLogLine).join('\n'))
      .then(() => {
        toast.success(t('app.logs.copied'))
      })
      .catch(() => {
        toast.error(t('app.logs.copyFailed'))
      })
  }

  const revealFolder = (): void => {
    const dataDir = system.data?.dataDir
    if (dataDir === undefined) return
    void platform.revealInFolder(`${dataDir}/logs`)
  }

  const filterOptionClass = (active: boolean): string =>
    `cursor-pointer rounded-[var(--r-sm)] border px-3 py-1 text-[length:var(--fs-13)] transition-colors ${
      active
        ? 'border-[color:var(--accent)] bg-[color:var(--accent-soft)] font-medium text-[color:var(--text)]'
        : 'border-transparent text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)]'
    }`

  const truncated = fetched > visible.length
  const desktop = platform.capabilities().desktop

  return (
    // R128 ② (card R9.4): the shared 1024px content column frames the page
    // and clips; the log view below keeps its own scroll region (min-h-0
    // flex-1 overflow-auto), so the column itself does not scroll.
    <ContentColumn data-part="settings-column" data-page="settings-logs" width="wide" scroll={false}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div data-part="logs-filter" role="group" aria-label={t('app.logs.filter')}>
            <button
              type="button"
              data-part="logs-filter-all"
              aria-pressed={filter === 'all'}
              className={filterOptionClass(filter === 'all')}
              onClick={() => {
                setFilter('all')
              }}
            >
              {t('app.logs.filter.all')}
            </button>
            <button
              type="button"
              data-part="logs-filter-warn"
              aria-pressed={filter === 'warn'}
              className={filterOptionClass(filter === 'warn')}
              onClick={() => {
                setFilter('warn')
              }}
            >
              {t('app.logs.filter.warn')}
            </button>
            <button
              type="button"
              data-part="logs-filter-error"
              aria-pressed={filter === 'error'}
              className={filterOptionClass(filter === 'error')}
              onClick={() => {
                setFilter('error')
              }}
            >
              {t('app.logs.filter.error')}
            </button>
          </div>
          <button type="button" data-part="logs-copy" onClick={copyAll} className={ACTION_BUTTON_CLASS}>
            {t('app.logs.copy')}
          </button>
          {desktop ? (
            <button type="button" data-part="logs-reveal" onClick={revealFolder} className={ACTION_BUTTON_CLASS}>
              {t('app.logs.reveal')}
            </button>
          ) : null}
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-2">
          <select
            data-part="logs-file"
            aria-label={t('app.logs.file')}
            value={file}
            onChange={(event) => {
              setFile(event.target.value)
            }}
            className="h-8 max-w-[320px] rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 text-[length:var(--fs-13)] text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
          >
            {LOG_FILES.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <span data-part="logs-count" className="text-[length:var(--fs-12)] text-[color:var(--text-3)]">
            {t('app.logs.count', { total: fetched })}
            {truncated ? ` · ${t('app.logs.truncated', { shown: visible.length })}` : ''}
            {exhausted ? '' : ` · ${t('app.logs.moreAvailable')}`}
          </span>
        </div>
        <label data-part="logs-follow-label" className="flex cursor-pointer items-center gap-2 text-[length:var(--fs-13)] text-[color:var(--text-2)]">
          <input
            type="checkbox"
            data-part="logs-follow"
            checked={follow}
            onChange={(event) => {
              setFollow(event.target.checked)
            }}
          />
          {t('app.logs.follow')}
        </label>
      </div>

      <div
        ref={scrollRef}
        onScroll={onScroll}
        data-part="logs-view"
        className="mt-3 min-h-0 flex-1 overflow-auto rounded-[var(--r-md)] border border-[color:var(--border)] bg-[color:var(--bg-subtle)] p-3"
      >
        {query.isLoading ? (
          <p data-part="logs-loading" className="text-[length:var(--fs-13)] text-[color:var(--text-3)]">
            {t('app.logs.loading')}
          </p>
        ) : query.isError ? (
          <p data-part="logs-error" className="text-[length:var(--fs-13)] text-[color:var(--danger)]">
            {t('app.logs.loadFailed')}
          </p>
        ) : visible.length === 0 ? (
          <p data-part="logs-empty" className="text-[length:var(--fs-13)] text-[color:var(--text-3)]">
            {t('app.logs.empty')}
          </p>
        ) : (
          <ol className="m-0 list-none p-0 font-[family-name:var(--mono)] text-[length:var(--fs-12)] leading-6">
            {visible.map((entry, index) => (
              <li key={`${entry.ts}-${index}`} data-part="logs-line" data-level={entry.level} className="whitespace-pre-wrap">
                <span className="text-[color:var(--text-3)]">{formatLogTime(entry.ts)} </span>
                <span className={LEVEL_CLASS[entry.level] ?? ''}>{entry.level.toUpperCase().padEnd(5)} </span>
                <span className="text-[color:var(--text-2)]">
                  [{entry.scope}] {entry.message}
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </ContentColumn>
  )
}
