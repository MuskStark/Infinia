// Chat page header (card F2.1; card U4 rebuilt it into the Cherry top-bar
// row, specs/web R83; card U14 / R106 removed the leading list-bar toggle —
// the session list column can no longer collapse). One 44px borderless row,
// left to right: the session title (plain text — card U-B removed the
// rendered-not-wired caret; this repo has no topic switcher, so a control
// that opens nothing must not look like a menu), the live session controls
// (F2.12 model/sandbox/plan/reasoning; static default entries on the
// new-session page), the read-only workspace entry (real `GET /workspace`
// binding; unbound renders 不使用工作目录), then at the row's end the
// action group: the session menu (F2.14) and the right-panel toggle —
// card U-B: without a session the group renders nothing instead of inert
// placeholders. Cherry reference: AgentChatNavbar/AgentConversationControls
// (AGPL-3.0, read-only structure reference); card U-B takes the entry
// geometry from ConversationTopBarPortal ([&_button]:h-7 [&_button]:px-1.5,
// gap-1.5) and the entry tone from ComposerControlScaffolding (12px medium
// labels in the foreground tone, icons/chevrons one step muted). All copy
// is i18n.
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SandboxLevel } from '@infinia/v2-protocol'

import {
  ChevronDownIcon,
  CircleSlashIcon,
  FolderIcon,
  SparklesIcon,
} from './icons.js'

export interface ChatHeaderProps {
  title: string
  /** Model id in effect; `null` renders the 选择模型 placeholder label. */
  modelLabel: string | null
  /** Sandbox level in effect (session value, else the default). */
  sandbox: SandboxLevel | null
  /**
   * Bound workspace name; `null` renders the 不使用工作目录 placeholder
   * (R83: the entry is a read-only projection of `GET /workspace`).
   */
  workspaceName: string | null
  /**
   * R116 (card P3): the wired workspace entry (WorkspaceEntry — the open
   * session's project directory with its copy/reveal menu). When present it
   * replaces the static read-only span; bare previews keep the R83 entry.
   */
  workspaceEntry?: ReactNode
  /**
   * Live model/sandbox controls (F2.12's `SessionControls`). When present it
   * replaces the static entries; without it (the new-session page) the
   * static entries stay.
   */
  controls?: ReactNode
  /** R83 right-panel toggle entry; rendered at the row's end. */
  workspaceToggle?: ReactNode
  /**
   * F2.14 session menu entry. When absent nothing renders in its spot
   * (card U-B: the new-session page has no session to menu on — no inert
   * placeholder buttons).
   */
  sessionMenu?: ReactNode
}

const SANDBOX_LABEL_KEYS: Record<SandboxLevel, 'app.chat.sandbox.read-only' | 'app.chat.sandbox.workspace-write' | 'app.chat.sandbox.full-access'> = {
  'read-only': 'app.chat.sandbox.read-only',
  'workspace-write': 'app.chat.sandbox.workspace-write',
  'full-access': 'app.chat.sandbox.full-access',
}

/** Shared icon-button geometry; the row's toggles reuse it. */
export const ICON_BUTTON_CLASS =
  'flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[var(--r-sm)] border-0 bg-transparent ' +
  'p-0 text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none [&_svg]:h-[18px] [&_svg]:w-[18px]'

/** Cherry-style top-bar entry: leading icon + 12px label + dropdown chevron
    (card U-B: 28px high, 6px side padding, medium-weight foreground label —
    ConversationTopBarPortal h-7/px-1.5 + ComposerControlScaffolding's
    `text-xs font-medium text-foreground`). */
const ENTRY_CLASS =
  'inline-flex h-[28px] max-w-[240px] items-center gap-1.5 whitespace-nowrap rounded-[var(--r-sm)] border-0 bg-transparent px-1.5 ' +
  'text-[length:var(--fs-12)] font-medium text-[color:var(--text)]'

/** A disabled dropdown affordance (rendered-not-wired, R83); card U-B moves
    the chevron up one muted step beside the foreground label. */
function EntryChevron(): ReactNode {
  return (
    <span aria-hidden="true" className="text-[color:var(--text-2)] [&_svg]:h-3.5 [&_svg]:w-3.5">
      <ChevronDownIcon />
    </span>
  )
}

export function ChatHeader({
  title,
  modelLabel,
  sandbox,
  workspaceName,
  workspaceEntry,
  controls,
  workspaceToggle,
  sessionMenu,
}: ChatHeaderProps) {
  const { t } = useTranslation()
  return (
    <header
      data-slot="chat-header"
      className="flex h-[44px] shrink-0 items-center gap-1.5 px-2.5"
    >
      {/* Session crumb (R106, card U14: the old leading list-bar toggle is
          gone — the row starts here). Card U-B: the decorative chevron after
          the title opened nothing, so it is gone — the title is plain text
          (same 13px medium, same max width) inside the 28px entry geometry. */}
      <div data-slot="chat-crumb" className="flex h-[28px] min-w-0 items-center px-1.5">
        <h1
          data-slot="chat-title"
          className="m-0 max-w-[24ch] truncate text-[length:var(--fs-13)] font-medium text-[color:var(--text)]"
        >
          {title}
        </h1>
      </div>
      {controls !== undefined ? (
        controls
      ) : (
        <>
          <span
            data-slot="model-entry"
            aria-label={t('app.chat.header.modelEntry')}
            title={t('app.chat.header.modelEntry')}
            className={ENTRY_CLASS}
          >
            <span aria-hidden="true" className="text-[color:var(--text-2)] [&_svg]:h-4 [&_svg]:w-4">
              <SparklesIcon />
            </span>
            <span className="truncate">{modelLabel ?? t('app.chat.picker.model.label')}</span>
            <EntryChevron />
          </span>
          {sandbox === null ? null : (
            <span
              data-slot="sandbox-entry"
              aria-label={t('app.chat.header.sandboxEntry')}
              title={t('app.chat.header.sandboxEntry')}
              className={ENTRY_CLASS}
            >
              <span className="truncate">{t(SANDBOX_LABEL_KEYS[sandbox])}</span>
              <EntryChevron />
            </span>
          )}
        </>
      )}
      {/* Workspace entry: R116 (card P3) mounts the wired WorkspaceEntry
          (the open session's project directory + copy/reveal menu); the
          static read-only R83 projection stays the bare-preview fallback. */}
      {workspaceEntry !== undefined ? (
        workspaceEntry
      ) : (
        <span
          data-slot="workspace-entry"
          data-part="workspace-entry"
          aria-label={t('app.chat.workspace.entry')}
          title={workspaceName === null ? t('app.chat.workspace.none') : t('app.chat.workspace.entry')}
          className={ENTRY_CLASS}
        >
          <span aria-hidden="true" className="text-[color:var(--text-2)] [&_svg]:h-4 [&_svg]:w-4">
            {workspaceName === null ? <CircleSlashIcon /> : <FolderIcon />}
          </span>
          <span className="truncate">
            {workspaceName === null ? t('app.chat.workspace.none') : workspaceName}
          </span>
          <EntryChevron />
        </span>
      )}
      <div className="min-w-0 flex-1" />
      {/* Header actions (F2.14/F2.15): the session menu and the right-panel
          toggle live at the row's end (R83). Card U-B (Cherry
          pages/home/Chat.tsx:333 — no conversation renders nothing): without
          a session the group renders nothing instead of two inert disabled
          placeholders; the working sidebar-panel toggle stays. */}
      {workspaceToggle !== undefined || sessionMenu !== undefined ? (
        <div
          role="group"
          aria-label={t('app.chat.header.actions')}
          data-slot="header-actions"
          className="flex items-center gap-1"
        >
          {workspaceToggle}
          {sessionMenu}
        </div>
      ) : null}
    </header>
  )
}
