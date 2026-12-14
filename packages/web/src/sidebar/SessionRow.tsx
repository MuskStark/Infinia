/*
 * One session row of the list bar (card F1.3; card U4 reshaped the anatomy,
 * specs/web R82; card R9.3 / R127 ④ set the row to the Cherry resource
 * list's 32px rounded row).
 *
 * Ported from Cherry Studio (AGPL-3.0), main@d8130a121a27e6cab56139b4d9b5ea42b7b25cca:
 *   - src/renderer/components/Sidebar/SidebarList.tsx — the row anatomy:
 *     icon slot + label, aria-current="page" on the active row, a context
 *     menu wrapping the row, and the row rendered as one full-width target.
 * Modified by Infinia, 2026: the entry-registry types, drag-reorder list,
 * tooltips, middle-click new-tab and @cherrystudio/ui imports are gone —
 * the menu uses the project UI package's ContextMenu re-export, all text
 * arrives via i18n, and the inline rename editor is new (upstream has no
 * rename). The delete action only invokes the caller's callback;
 * confirmation stays with the shell.
 * Modified again (card U4, R82): the row is single-line like the reference —
 * a leading slot + the title + the status marker; the model/status subtitle
 * line is gone. Archived rows stay listed at reduced opacity so
 * un-archiving keeps its entry point.
 * Modified again (card U-A, Cherry `TopicListBody` / `ConversationRowStatus`
 * / `resourceListLayout.ts`): the leading slot is an EMPTY 24px block (the
 * pastel id square is gone), an idle row renders NO status marker, running
 * spins a 12px arc, awaiting approval wears a small accent pill,
 * cancelled/error a 12px alert glyph in `--danger`, the selected row fills
 * with the `--bg-hover` neutral and sets its title in font-medium, and the
 * inline rename editor is a borderless transparent 24px input in the row's
 * text style.
 * Modified again (card U21, specs/web R151): the appearance page's 右键菜单
 *样式 preference acts here — 原生 skips the ContextMenu wrapper entirely so a
 * right click reaches the host's native menu; Cherry (default) keeps the
 * custom menu.
 */
import { useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger, type SessionStatusTone } from '@infinia/v2-ui'
import type { Session } from '@infinia/v2-protocol'

import { useChatPrefsStore } from '../state/chatPrefs.js'
import { AlertCircleIcon, SpinnerIcon } from './icons.js'

export interface SessionRowProps {
  session: Session
  /** Active session gets aria-current="page" and the selected tone. */
  active: boolean
  /** Status marker projection (running spinner / accent pill / danger glyph / none). */
  tone: SessionStatusTone
  /** Localized status text; names the marker for assistive tech. */
  statusLabel: string
  onSelect: (sessionId: string) => void
  onPin: (sessionId: string) => void
  onUnpin: (sessionId: string) => void
  onArchive: (sessionId: string) => void
  onRename: (sessionId: string, title: string) => void
  onDelete: (sessionId: string) => void
}

interface MenuAction {
  key: 'pin' | 'archive' | 'rename' | 'delete'
  label: string
  select: () => void
}

const ROW_CLASS =
  'flex h-8 w-full items-center gap-2 rounded-lg border-0 px-2 text-left ' +
  'text-[length:var(--fs-13)] text-[color:var(--text)] transition-colors focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

/**
 * Card U-A (Cherry `resourceListLayout.ts` leading-slot base): an EMPTY 24px
 * slot keeps every title aligned on the same leading edge — the pastel id
 * square is gone.
 */
function SessionLeadingSlot(): ReactNode {
  return (
    <span
      aria-hidden="true"
      data-part="session-avatar"
      className="flex h-6 w-6 shrink-0 items-center justify-center"
    />
  )
}

/**
 * Card U-A (Cherry `ConversationRowStatus.tsx` / `TopicListBody.tsx`): an
 * idle row renders NOTHING (the green dot is gone); running spins a 12px
 * arc, awaiting approval wears a small accent pill, cancelled/error a 12px
 * alert glyph in `--danger`. The marker keeps `role="img"` +
 * `aria-label={label}`, exactly the accessible name the dot had.
 */
function SessionRowStatus({ tone, label }: { tone: SessionStatusTone; label: string }): ReactNode {
  if (tone === 'ok') return null
  if (tone === 'awaiting-approval') {
    return (
      <span
        role="img"
        aria-label={label}
        data-tone={tone}
        className="max-w-full shrink-0 truncate rounded-full bg-[color:var(--accent-soft)] px-1.5 text-[10px] font-medium leading-4 text-[color:var(--accent)]"
      >
        {label}
      </span>
    )
  }
  const danger = tone === 'neutral'
  return (
    <span
      role="img"
      aria-label={label}
      data-tone={tone}
      className={
        'flex h-3 w-3 shrink-0 items-center justify-center [&_svg]:h-3 [&_svg]:w-3 ' +
        (danger ? 'text-[color:var(--danger)]' : 'text-[color:var(--text-3)] animate-spin')
      }
    >
      {danger ? <AlertCircleIcon /> : <SpinnerIcon />}
    </span>
  )
}

export function SessionRow({
  session,
  active,
  tone,
  statusLabel,
  onSelect,
  onPin,
  onUnpin,
  onArchive,
  onRename,
  onDelete,
}: SessionRowProps) {
  const { t } = useTranslation()
  const [renaming, setRenaming] = useState(false)
  const [draft, setDraft] = useState('')
  // R151 ②: 右键菜单样式=原生 drops the custom context menu (and its
  // keyboard-open path) so the row's right click stays with the host.
  const menuStyle = useChatPrefsStore((state) => state.prefs.menuStyle)

  // specs/web/SPEC.md R41: a never-messaged session carries `title: ''` —
  // the row shows the localized 新会话 fallback so it is not just a dot.
  // The rename editor keeps the raw (empty) title; its non-empty commit
  // gate is unchanged.
  const title = session.title === '' ? t('app.chat.title.new') : session.title

  const startRename = () => {
    setDraft(session.title)
    setRenaming(true)
  }
  const commitRename = () => {
    setRenaming(false)
    const trimmed = draft.trim()
    if (trimmed !== '' && trimmed !== session.title) onRename(session.id, trimmed)
  }
  const cancelRename = () => setRenaming(false)

  if (renaming) {
    // Card U-A (Cherry `ResourceList.tsx` RenameField): a borderless,
    // transparent 24px input in the row's own text style — no bordered box.
    return (
      <div data-renaming="true" className="flex h-8 items-center gap-2 px-2">
        <input
          type="text"
          autoFocus
          value={draft}
          aria-label={t('app.sidebar.rename.label')}
          onChange={(event) => setDraft(event.target.value)}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
            // An IME's Enter confirms the candidate, not the rename.
            if (event.key === 'Enter') {
              if (!event.nativeEvent.isComposing) commitRename()
            } else if (event.key === 'Escape') cancelRename()
          }}
          onBlur={commitRename}
          className="h-6 min-w-0 flex-1 border-0 bg-transparent px-0 text-[length:var(--fs-13)] text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
        />
        <SessionRowStatus tone={tone} label={statusLabel} />
      </div>
    )
  }

  const actions: MenuAction[] = [
    {
      key: 'pin',
      label: session.pinned ? t('app.sidebar.menu.unpin') : t('app.sidebar.menu.pin'),
      select: () => (session.pinned ? onUnpin(session.id) : onPin(session.id)),
    },
    { key: 'archive', label: t('app.sidebar.menu.archive'), select: () => onArchive(session.id) },
    { key: 'rename', label: t('app.sidebar.menu.rename'), select: startRename },
    { key: 'delete', label: t('app.sidebar.menu.delete'), select: () => onDelete(session.id) },
  ]

  /**
   * Radix's context menu only opens on a pointer right-click; the standard
   * keyboard path (Shift+F10, or the ContextMenu key) is brought up by
   * synthesizing the same event centered on the row, so the menu lands
   * where a sighted user expects it.
   */
  const openMenuFromKeyboard = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu')) return
    event.preventDefault()
    const rect = event.currentTarget.getBoundingClientRect()
    event.currentTarget.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2,
      }),
    )
  }

  const rowButton = (
    <button
      type="button"
      data-part="session-row"
      data-session-id={session.id}
      data-pinned={session.pinned ? 'true' : undefined}
      data-archived={session.archived ? 'true' : undefined}
      aria-current={active ? 'page' : undefined}
      onClick={() => onSelect(session.id)}
      onKeyDown={menuStyle === 'native' ? undefined : openMenuFromKeyboard}
      className={[
        ROW_CLASS,
        // Card U-A (Cherry `resourceListLayout.ts` selected row): the
        // selected fill is the `--bg-hover`-strength neutral — the closer of
        // --bg-muted/--bg-hover to Cherry's black 8% light / white 14% dark
        // in the light theme, and the same fill hover already uses (Cherry
        // pairs row-hover with row-selected) — plus font-medium on the
        // title, the only emphasis selection adds.
        active ? 'bg-[color:var(--bg-hover)] hover:bg-[color:var(--bg-hover)]' : 'hover:bg-[color:var(--bg-hover)]',
        session.archived ? 'opacity-55' : '',
      ].join(' ')}
    >
      <SessionLeadingSlot />
      <span className={active ? 'min-w-0 flex-1 truncate font-medium' : 'min-w-0 flex-1 truncate'}>{title}</span>
      <SessionRowStatus tone={tone} label={statusLabel} />
    </button>
  )

  if (menuStyle === 'native') return rowButton

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{rowButton}</ContextMenuTrigger>
      <ContextMenuContent>
        {actions.map((action) => (
          <ContextMenuItem key={action.key} onSelect={action.select}>
            {action.label}
          </ContextMenuItem>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  )
}
