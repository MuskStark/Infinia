// Session menu (card F2.14; card U12 / specs/web R104 added the 新对话
// entry): the「…」entry in the header actions. Five actions — new
// conversation (the shared reuse-or-create action, injected by the page),
// rename (prompt → PATCH /sessions/:id), copy workspace path
// (GET /workspace, disabled while unbound), export Markdown
// (GET /sessions/:id/export with a local buildSessionMarkdown fallback) and
// clear session (danger confirm → POST /sessions/:id/clear). Props-driven
// and shell-free: the Api and the clipboard/download seams arrive as props
// (clipboard via the injected copyText, saving via the injected
// downloadText — this component never touches navigator.* itself), and the
// header mounts it wherever it likes. Every failure surfaces as a toast.
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Session } from '@infinia/v2-protocol'
import type { Api, SessionView } from '@infinia/v2-client'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  useDialog,
  useToast,
} from '@infinia/v2-ui'

import { useApi } from '../session/api.js'
import { buildSessionMarkdown, exportFilename, type SessionMarkdownMeta } from './buildSessionMarkdown.js'

export interface SessionMenuProps {
  session: Session
  /** The folded transcript; feeds the local export fallback. */
  view: SessionView
  /** Overrides the Api from the provider; tests inject a recording stub. */
  api?: Api
  /** Called after a rename or a clear succeeded. */
  onChanged?: () => void
  /**
   * The shared reuse-or-create new-session action (R27 semantics; R104
   * moved the last remaining entry point into this menu). Omitted hides
   * the item (bare previews without the provider stack).
   */
  onNewSession?: () => void
  /** Clipboard seam; the host wires the platform or navigator capability. */
  copyText(text: string): Promise<void>
  /** Download seam; the host decides how the file is saved. */
  downloadText(filename: string, text: string): Promise<void> | void
}

// Same geometry as the header's icon buttons (chat/layout/ChatHeader.tsx);
// copied, not imported, so the menu stays independent of the shell files.
const ICON_BUTTON_CLASS =
  'flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[var(--r-sm)] border-0 bg-transparent ' +
  'p-0 text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none [&_svg]:h-[18px] [&_svg]:w-[18px]'

const CLEAR_ITEM_CLASS =
  'text-[color:var(--danger)] data-[highlighted]:text-[color:var(--danger)] focus:text-[color:var(--danger)]'

/** The「…」glyph; geometry follows the header icon conventions. */
function MoreIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="currentColor"
      stroke="none"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="5" cy="12" r="1.75" />
      <circle cx="12" cy="12" r="1.75" />
      <circle cx="19" cy="12" r="1.75" />
    </svg>
  )
}

export function SessionMenu({ session, view, api, onChanged, onNewSession, copyText, downloadText }: SessionMenuProps) {
  const { t } = useTranslation()
  const contextApi = useApi()
  const client = api ?? contextApi
  const dialog = useDialog()
  const toast = useToast()

  // The workspace binding is fetched when the menu opens; null keeps the
  // copy entry disabled until a bound root path is known (R16/R17).
  const [rootPath, setRootPath] = useState<string | null>(null)
  const workspaceTicket = useRef(0)

  const displayTitle = session.title === '' ? t('app.chat.title.new') : session.title

  const loadWorkspace = (open: boolean): void => {
    if (!open) return
    const ticket = workspaceTicket.current + 1
    workspaceTicket.current = ticket
    client.workspace.getWorkspace().then(
      (workspace) => {
        if (ticket === workspaceTicket.current) setRootPath(workspace.rootPath)
      },
      () => {
        if (ticket !== workspaceTicket.current) return
        setRootPath(null)
        toast.error(t('app.chat.menu.copyPath.loadFailed'))
      },
    )
  }

  const rename = (): void => {
    void dialog
      .prompt({
        title: t('app.chat.menu.rename.title'),
        message: t('app.chat.menu.rename.message'),
        defaultValue: session.title,
        confirmLabel: t('app.chat.menu.rename'),
        cancelLabel: t('app.chat.common.cancel'),
      })
      .then(async (value) => {
        if (value === null) return
        try {
          await client.sessions.updateSession(session.id, { title: value })
          onChanged?.()
        } catch {
          toast.error(t('app.chat.menu.rename.failed'))
        }
      })
  }

  const copyPath = (): void => {
    if (rootPath === null) return
    copyText(rootPath)
      .then(() => {
        toast.success(t('app.chat.menu.copyPath.copied'))
      })
      .catch(() => {
        toast.error(t('app.chat.menu.copyPath.failed'))
      })
  }

  const exportMarkdown = (): void => {
    const filename = exportFilename(session.title, session.id)
    const meta: SessionMarkdownMeta = {
      title: displayTitle,
      sessionId: session.id,
      generatedAt: new Date().toISOString(),
    }
    // Server markdown first; on failure fall back to the local view so the
    // file always lands (R19 content = the folded session log).
    client.sessions
      .exportSession(session.id)
      .catch(() => {
        toast.error(t('app.chat.menu.export.fallback'))
        return buildSessionMarkdown(view, meta)
      })
      .then((text) => downloadText(filename, text))
      .then(() => {
        toast.success(t('app.chat.menu.export.done'))
      })
      .catch(() => {
        toast.error(t('app.chat.menu.export.failed'))
      })
  }

  const clear = (): void => {
    void dialog
      .confirm({
        title: t('app.chat.menu.clear.title'),
        message: t('app.chat.menu.clear.message', { title: displayTitle }),
        confirmLabel: t('app.chat.menu.clear.confirm'),
        cancelLabel: t('app.chat.common.cancel'),
        danger: true,
      })
      .then(async (confirmed) => {
        if (!confirmed) return
        try {
          await client.sessions.clearSession(session.id)
          onChanged?.()
        } catch {
          toast.error(t('app.chat.menu.clear.failed'))
        }
      })
  }

  return (
    <DropdownMenu onOpenChange={loadWorkspace}>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={t('app.chat.menu.label')} data-slot="session-menu" className={ICON_BUTTON_CLASS}>
          <MoreIcon />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {/* R104: the 新对话 entry (the reuse-or-create action) lives here
            since the title band's「＋」went away with the tab strip. R114:
            the action resolves the target project itself; the wrapper keeps
            Radix's onSelect event out of the action's projectId parameter. */}
        {onNewSession !== undefined && (
          <DropdownMenuItem data-part="menu-new-session" onSelect={() => onNewSession()}>
            {t('app.chat.menu.new')}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem data-part="menu-rename" onSelect={rename}>
          {t('app.chat.menu.rename')}
        </DropdownMenuItem>
        <DropdownMenuItem
          data-part="menu-copy-path"
          data-root-path={rootPath ?? ''}
          disabled={rootPath === null}
          onSelect={copyPath}
        >
          {t('app.chat.menu.copyPath')}
        </DropdownMenuItem>
        <DropdownMenuItem data-part="menu-export" onSelect={exportMarkdown}>
          {t('app.chat.menu.export')}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className={CLEAR_ITEM_CLASS} data-part="menu-clear" onSelect={clear}>
          {t('app.chat.menu.clear')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
