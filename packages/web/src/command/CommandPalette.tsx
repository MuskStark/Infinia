// Command palette (card F1.5). Built on the upstream `command` primitives
// passed through @infinia/v2-ui (the CommandDialog wraps the Radix dialog,
// so Escape, overlay dismissal, focus and arrow/enter navigation are all
// upstream behaviour — nothing hand-rolled here). Four result kinds:
//   - jump to page      — derived from the nav rail's item table (nav/items)
//   - new session       — navigates to `/` and calls the injectable
//                         onNewSession callback (default: navigation only)
//   - search sessions   — debounced listSessions({query, limit: 30}), item
//                         navigates to /sessions/:id
//   - workspace files   — bounded-BFS name search (workspaceSearch.ts), item
//                         calls the injectable onOpenWorkspaceFile(path)
// An empty query shows only the page and new-session groups; the two search
// groups mount only for a non-empty (debounced) query. Visible copy is i18n
// only; open state lives in paletteStore so shortcuts and the tab bar's
// search button drive the same palette.
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ApiError } from '@infinia/v2-client'
import type { SessionList, TreeNode } from '@infinia/v2-protocol'
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@infinia/v2-ui'

import { routes } from '../app/router.js'
import { useApi } from '../chat/session/api.js'
import { NAV_ITEMS } from '../nav/items.js'
import {
  closeCommandPalette,
  useCommandPaletteStore,
} from './paletteStore.js'
import { searchWorkspaceFiles } from './workspaceSearch.js'

/** Card F1.5: 搜索并切换会话（前 30）. */
export const SESSION_RESULT_LIMIT = 30

/** Debounce before the session/file searches fire (tests pass 0). */
export const DEFAULT_SEARCH_DEBOUNCE_MS = 200

export interface CommandPaletteProps {
  /** Runs after navigating to `/` for the new-session item. Optional. */
  onNewSession?: () => void
  /** Runs when a workspace-file result is chosen. Optional. */
  onOpenWorkspaceFile?: (path: string) => void
  /** Search debounce in milliseconds; defaults to DEFAULT_SEARCH_DEBOUNCE_MS. */
  searchDebounceMs?: number
}

export function CommandPalette(props: CommandPaletteProps) {
  const open = useCommandPaletteStore((state) => state.open)
  // When closed the palette renders nothing and touches no provider: bare
  // shells (nav/tabs/route tests, previews without the Api/dialog stack)
  // keep working with the palette mounted.
  if (!open) return null
  return <OpenPalette {...props} />
}

function OpenPalette({ onNewSession, onOpenWorkspaceFile, searchDebounceMs = DEFAULT_SEARCH_DEBOUNCE_MS }: CommandPaletteProps) {
  const { t } = useTranslation()
  const setOpen = useCommandPaletteStore((state) => state.setOpen)
  const navigate = useNavigate()
  const api = useApi()
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [files, setFiles] = useState<TreeNode[]>([])

  // Mounting IS a fresh open: state starts from an empty query (no stale
  // results or selection left from the previous session).
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), searchDebounceMs)
    return () => clearTimeout(timer)
  }, [query, searchDebounceMs])

  const hasQuery = debouncedQuery !== ''

  const sessionsQuery = useQuery<SessionList, ApiError>({
    queryKey: ['command-palette', 'sessions', debouncedQuery],
    queryFn: ({ signal }) =>
      api.sessions.listSessions({ query: debouncedQuery, limit: SESSION_RESULT_LIMIT }, { signal }),
    enabled: hasQuery,
  })

  // Workspace files crawl on demand (not react-query: the BFS issues a whole
  // series of directory requests under one budget, which is one logical
  // search, not many cacheable queries).
  useEffect(() => {
    if (!hasQuery) {
      setFiles([])
      return
    }
    const controller = new AbortController()
    let cancelled = false
    void searchWorkspaceFiles(api.workspace, debouncedQuery, controller.signal).then(
      (nodes) => {
        if (!cancelled) setFiles(nodes)
      },
      () => {
        if (!cancelled) setFiles([])
      },
    )
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [hasQuery, debouncedQuery, api])

  /** Closes first so focus has already left the dialog when the action runs. */
  const runItem = (action: () => void): void => {
    closeCommandPalette()
    action()
  }

  const pages = NAV_ITEMS.filter((item) => item.to !== null)
  const sessions = sessionsQuery.data?.items ?? []

  return (
    <CommandDialog
      description={t('app.palette.description')}
      onOpenChange={setOpen}
      open
      title={t('app.palette.title')}
    >
      <CommandInput
        onValueChange={setQuery}
        placeholder={t('app.palette.placeholder')}
        value={query}
      />
      <CommandList>
        <CommandEmpty>{t('app.palette.empty')}</CommandEmpty>
        <CommandGroup heading={t('app.palette.group.pages')}>
          {pages.map((item) => (
            <CommandItem
              key={item.id}
              keywords={[t(item.labelKey)]}
              onSelect={() => runItem(() => { void navigate({ to: item.to ?? '/' }) })}
              value={`page:${item.id}`}
            >
              {t(item.labelKey)}
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandGroup>
          <CommandItem
            keywords={[t('app.palette.newSession')]}
            onSelect={() =>
              runItem(() => {
                void navigate({ to: routes.home })
                onNewSession?.()
              })
            }
            value="new-session"
          >
            {t('app.palette.newSession')}
          </CommandItem>
        </CommandGroup>
        {sessions.length > 0 && (
          <CommandGroup heading={t('app.palette.group.sessions')}>
            {sessions.map((session) => {
              const title = session.title === '' ? t('app.chat.title.new') : session.title
              return (
                <CommandItem
                  key={session.id}
                  keywords={[title]}
                  onSelect={() => runItem(() => { void navigate({ to: `/sessions/${session.id}` }) })}
                  value={`session:${session.id}`}
                >
                  {title}
                </CommandItem>
              )
            })}
          </CommandGroup>
        )}
        {files.length > 0 && (
          <CommandGroup heading={t('app.palette.group.files')}>
            {files.map((file) => (
              <CommandItem
                key={file.path}
                keywords={[file.name, file.path]}
                onSelect={() => runItem(() => { onOpenWorkspaceFile?.(file.path) })}
                value={`file:${file.path}`}
              >
                {file.path}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </CommandDialog>
  )
}
