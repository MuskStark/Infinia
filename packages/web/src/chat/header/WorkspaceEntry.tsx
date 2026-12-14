/*
 * The R116 header workspace entry (specs/web R116, card P3; supersedes the
 * read-only R83 ④ entry): shows the OPEN session's effective directory name
 * — `GET /workspace?sessionId=` (specs/projects R10) resolves the session's
 * project root — and clicking opens a small menu: the full path (click to
 * copy), the desktop-only「在访达/资源管理器中显示」reveal (the Data page's
 * 打开目录 platform capability) and「复制目录路径」. Sessions cannot change
 * directory (specs/projects R6) — there is deliberately NO picker here.
 * Without an open session the host-level binding shows (the R83 fallback);
 * unbound keeps the inert 不使用工作目录 entry.
 */
import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, useToast } from '@infinia/v2-ui'
import type { ApiError } from '@infinia/v2-client'
import type { Workspace } from '@infinia/v2-protocol'

import { useApi } from '../session/api.js'
import { WORKSPACE_QUERY_KEY } from '../session/queries.js'
import { CircleSlashIcon, FolderIcon } from '../layout/icons.js'
import { usePlatform } from '../../platform/PlatformProvider.js'

export interface WorkspaceEntryProps {
  /** The open session id, or `null` on the new-session page. */
  sessionId: string | null
}

const SESSION_WORKSPACE_QUERY_ROOT = ['workspace', 'session'] as const

/** Shared entry geometry/tone (chat/layout/ChatHeader.tsx conventions; card
    U-B: 28px high, 6px side padding, 12px medium foreground label — Cherry
    ConversationTopBarPortal h-7/px-1.5 + ComposerControlScaffolding). */
const ENTRY_CLASS =
  'inline-flex h-[28px] max-w-[240px] items-center gap-1.5 whitespace-nowrap rounded-[var(--r-sm)] border-0 bg-transparent px-1.5 ' +
  'text-[length:var(--fs-12)] font-medium text-[color:var(--text)]'

/** The entry as a dropdown trigger (bound state). */
const TRIGGER_CLASS = `${ENTRY_CLASS} cursor-pointer transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none [&_svg]:h-4 [&_svg]:w-4`

function EntryGlyph({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden="true" className="text-[color:var(--text-2)] [&_svg]:h-4 [&_svg]:w-4">
      {children}
    </span>
  )
}

function ChevronGlyph(): ReactNode {
  return (
    <span aria-hidden="true" className="text-[color:var(--text-2)] [&_svg]:h-3.5 [&_svg]:w-3.5">
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        <path d="m7 10 5 5 5-5" />
      </svg>
    </span>
  )
}

export function WorkspaceEntry({ sessionId }: WorkspaceEntryProps): ReactNode {
  const { t } = useTranslation()
  const api = useApi()
  const platform = usePlatform()
  const toast = useToast()
  const desktop = platform.capabilities().desktop

  // R116: the session-effective binding (the project root). No session →
  // the host-level binding (the R83 fallback for the new-session page).
  const sessionWorkspace = useQuery<Workspace, ApiError>({
    queryKey: [...SESSION_WORKSPACE_QUERY_ROOT, sessionId ?? ''],
    queryFn: ({ signal }) => api.workspace.getWorkspace({ sessionId: sessionId ?? undefined }, { signal }),
    enabled: sessionId !== null,
  })
  const hostWorkspace = useQuery<Workspace, ApiError>({
    queryKey: WORKSPACE_QUERY_KEY,
    queryFn: ({ signal }) => api.workspace.getWorkspace({}, { signal }),
    enabled: sessionId === null,
  })
  const workspace = sessionId !== null ? sessionWorkspace.data : hostWorkspace.data
  const name = workspace?.name ?? null
  const rootPath = workspace?.rootPath ?? null

  const copyPath = (path: string): void => {
    platform.copyText(path).then(
      () => {
        toast.success(t('app.chat.workspace.copyPath.copied'))
      },
      () => {
        toast.error(t('app.chat.workspace.copyPath.failed'))
      },
    )
  }

  const reveal = (path: string): void => {
    void platform.revealInFolder(path).then((opened) => {
      if (!opened) toast.error(t('app.chat.workspace.reveal.failed'))
    })
  }

  if (rootPath === null) {
    // Unbound: the inert R83 entry (no menu — nothing to copy or reveal).
    return (
      <button
        type="button"
        data-slot="workspace-entry"
        data-part="workspace-entry"
        aria-label={t('app.chat.workspace.none')}
        title={t('app.chat.workspace.none')}
        disabled
        className={`${ENTRY_CLASS} cursor-default opacity-60`}
      >
        <EntryGlyph>
          <CircleSlashIcon />
        </EntryGlyph>
        <span className="truncate">{t('app.chat.workspace.none')}</span>
        <ChevronGlyph />
      </button>
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-slot="workspace-entry"
          data-part="workspace-entry"
          // The accessible name is the visible directory name (no generic
          // aria-label — screen readers should read which directory).
          title={rootPath}
          className={TRIGGER_CLASS}
        >
          <EntryGlyph>
            <FolderIcon />
          </EntryGlyph>
          <span className="truncate">{name === null ? rootPath : name}</span>
          <ChevronGlyph />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" data-testid="workspace-menu">
        <DropdownMenuItem data-part="workspace-path" title={rootPath} onSelect={() => copyPath(rootPath)}>
          {rootPath}
        </DropdownMenuItem>
        {desktop ? (
          <DropdownMenuItem data-part="workspace-reveal" onSelect={() => reveal(rootPath)}>
            {t('app.chat.workspace.reveal')}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem data-part="workspace-copy-path" onSelect={() => copyPath(rootPath)}>
          {t('app.chat.workspace.copyPath')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
