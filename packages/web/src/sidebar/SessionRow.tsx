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
 * spins a 12px arc, awaiting approval wears a small warning pill (R154 —
 * card V-D moved it off the accent), cancelled/error a 12px alert glyph in
 * `--danger`, the selected row fills with the `--bg-hover` neutral and sets
 * its title in font-medium, and the inline rename editor is a borderless
 * transparent 24px input in the row's text style.
 * Modified again (card U21, specs/web R151): the appearance page's 右键菜单
 *样式 preference acts here — 原生 skips the ContextMenu wrapper entirely so a
 * right click reaches the host's native menu; Cherry (default) keeps the
 * custom menu.
 * Modified again (card V-E, specs/web R158): a trailing hover pin at the
 * row's right edge (Cherry `TopicListBody`'s pin action inside
 * `ResourceList`'s ItemActions) — revealed by the 0fr→1fr grid reserve on
 * hover / keyboard focus / active row, always visible with a filled glyph
 * while pinned, driving the same onPin/onUnpin as the menu's 置顶 item.
 * Archived rows keep the menu-only affordance.
 * Modified again (card V-H, specs/web R158 amendment): the row is a
 * div[role=button][tabindex=0] like the house pattern
 * (settings/providers/list/row.tsx) — Cherry `TopicListBody` renders its row
 * a non-button element, and a real <button> may not nest inside another
 * <button>; Enter / Space activate the row from itself, aria-current, the
 * right-click / Shift+F10 menu and every class are unchanged. The pin moves
 * into Cherry's `ItemActions` shape: a `session-row-actions` wrapper carries
 * the grid reserve and a constant gap-cancelling margin (see PIN_SLOT_CLASS).
 * Modified again (card W-E, specs/web R162): the row's TITLE span rides in
 * the sidebar hover preview's trigger (Cherry wraps `ResourceList.ItemTitle`,
 * never the row) — the trigger adds no DOM node, takes no keyboard focus, and
 * a right-click on the row retracts an open card with the menu.
 * Modified again (card W-F, specs/web R163): the whole row is the drag
 * handle (no drag-handle glyph) — pointerdown arms the sidebar's drag
 * machine, an active drag wears `data-dragging` (transition off, the row
 * translated imperatively by the hook), the pin slot and the rename editor
 * are excluded zones (`data-no-dnd`), the insertion caret renders on the row
 * edge the drop would land at, and Ctrl/⌘+ArrowUp/Down moves the focused row
 * one place within its own group, persisted like a drop. No new aria-live
 * region exists in the column, so a keyboard move gets none.
 */
import { useEffect, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger, type SessionStatusTone } from '@infinia/v2-ui'
import type { Session } from '@infinia/v2-protocol'

import { useChatPrefsStore } from '../state/chatPrefs.js'
import { SessionPreview } from './SessionPreviewCard.js'
import { useSessionPreviewGroup } from './sessionPreview.js'
import { useSessionDragController } from './useSessionDragReorder.js'
import { AlertCircleIcon, PinIcon, SpinnerIcon } from './icons.js'

export interface SessionRowProps {
  session: Session
  /** Active session gets aria-current="page" and the selected tone. */
  active: boolean
  /** Status marker projection (running spinner / warning pill / danger glyph / none). */
  tone: SessionStatusTone
  /** Localized status text; names the marker for assistive tech. */
  statusLabel: string
  /** R162: the group's project name for the hover card; null omits the line. */
  previewProjectName?: string | null
  /**
   * R163: the row's project-group id (the drag scope); undefined in bare
   * chrome (no sidebar matrix) where the row never drags.
   */
  groupId?: string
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
  // `group` scopes the pin button's group-hover reveal (card V-E).
  // `relative` anchors the W-F insertion caret; the dragging variant turns
  // the row's own transition off while it follows the pointer.
  'relative flex h-8 w-full items-center gap-2 rounded-lg border-0 px-2 text-left group ' +
  'text-[length:var(--fs-13)] text-[color:var(--text)] transition-colors data-[dragging=true]:transition-none ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

/**
 * Card V-H (Cherry `ResourceList.tsx:636-651` ItemActions): the wrapper
 * carries the grid reserve — a zero-width `grid-cols-[0fr]` track expanded
 * to `1fr` on hover, keyboard focus (`focus-within`), the active row and the
 * pinned state; the inner clip div keeps the track's base size at zero and
 * clips the fixed 20px button (never `display:none`, `motion-reduce` never
 * animates). The constant `-ml-2` cancels the row's 8px `gap-2` exactly as
 * Cherry's `-ml-1.5` cancels its 6px `gap-1.5`, so a COLLAPSED pin leaves no
 * gap at all and the reveal eats only the title's truncation — the status
 * marker never moves. Cherry's `-mr-1` edge pull applies to rows without a
 * leading slot (`group-has-[[data-resource-list-leading-slot=true]]:mr-0`);
 * every session row leads with one, so the right margin stays 0.
 */
const PIN_SLOT_CLASS =
  '-ml-2 grid shrink-0 grid-cols-[0fr] pointer-events-none opacity-0 ' +
  'transition-[grid-template-columns,opacity] duration-150 motion-reduce:transition-none ' +
  'focus-within:pointer-events-auto focus-within:grid-cols-[1fr] focus-within:opacity-100 ' +
  'group-hover:pointer-events-auto group-hover:grid-cols-[1fr] group-hover:opacity-100 ' +
  'data-[active=true]:pointer-events-auto data-[active=true]:grid-cols-[1fr] data-[active=true]:opacity-100 ' +
  'data-[pinned=true]:pointer-events-auto data-[pinned=true]:grid-cols-[1fr] data-[pinned=true]:opacity-100'

/** Cherry's inner clip div verbatim (`ResourceList.tsx` ItemActions). */
const PIN_SLOT_INNER_CLASS = 'flex min-w-0 items-center overflow-hidden'

/**
 * Card V-E/V-H (Cherry `ResourceList.tsx` ItemAction): the button is a fixed
 * 20px slot — the wrapper above owns the 0fr→1fr reserve, the button owns
 * its visibility (opacity / pointer-events under the same reveal chains) and
 * the hover fill; the glyph rides at 14px (Cherry `PinIcon size={14}`) and
 * keyboard focus rings the button itself.
 */
const PIN_BUTTON_CLASS =
  'flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent p-0 ' +
  'pointer-events-none opacity-0 transition-opacity duration-150 ' +
  'focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:shadow-[var(--focus)] focus-visible:outline-none ' +
  'group-hover:pointer-events-auto group-hover:opacity-100 ' +
  'data-[active=true]:pointer-events-auto data-[active=true]:opacity-100 ' +
  'data-[pinned=true]:pointer-events-auto data-[pinned=true]:opacity-100 ' +
  'hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] [&_svg]:h-3.5 [&_svg]:w-3.5'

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
 * arc, awaiting approval wears a small warning pill (`--warning-soft` /
 * `--warning` — card V-D moved it off the accent per specs/web R154),
 * cancelled/error a 12px alert glyph in `--danger`. The marker keeps
 * `role="img"` + `aria-label={label}`, exactly the accessible name the dot
 * had.
 */
function SessionRowStatus({ tone, label }: { tone: SessionStatusTone; label: string }): ReactNode {
  if (tone === 'ok') return null
  if (tone === 'awaiting-approval') {
    return (
      <span
        role="img"
        aria-label={label}
        data-tone={tone}
        className="max-w-full shrink-0 truncate rounded-full bg-[color:var(--warning-soft)] px-1.5 text-[10px] font-medium leading-4 text-[color:var(--warning)]"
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

/**
 * Card V-E/V-H (specs/web R158 / E281; Cherry `TopicListBody.tsx` pin action
 * inside `ResourceList`'s ItemActions): a real button at the row's trailing
 * edge, BEFORE the status marker's slot, so the marker keeps its position
 * while the title absorbs the reveal. The reserve lives on the wrapper
 * (`session-row-actions`, PIN_SLOT_CLASS), the button on its clipped inner
 * slot. Hidden until the row is hovered, keyboard-focused or active; a
 * pinned row keeps it permanently expanded with a filled glyph in `--text`.
 * The accessible name reuses the menu's 置顶/取消置顶 keys; the click is the
 * SAME handler the menu item calls, with stopPropagation so the row does not
 * also navigate. Archived rows keep the menu-only affordance (the wrapper
 * must vanish with the button — a bare reserve would still eat the gap).
 */
function SessionPinSlot({
  session,
  active,
  onPin,
  onUnpin,
}: {
  session: Session
  active: boolean
  onPin: (sessionId: string) => void
  onUnpin: (sessionId: string) => void
}): ReactNode {
  const { t } = useTranslation()
  if (session.archived) return null
  const pinned = session.pinned
  const label = pinned ? t('app.sidebar.menu.unpin') : t('app.sidebar.menu.pin')
  return (
    <div
      data-part="session-row-actions"
      data-active={active ? 'true' : undefined}
      data-pinned={pinned ? 'true' : undefined}
      // Card W-F (R163): an excluded drag zone — a press here never drags.
      data-no-dnd="true"
      className={PIN_SLOT_CLASS}
    >
      <div className={PIN_SLOT_INNER_CLASS}>
        <button
          type="button"
          data-part="session-pin"
          data-active={active ? 'true' : undefined}
          data-pinned={pinned ? 'true' : undefined}
          aria-pressed={pinned}
          aria-label={label}
          title={label}
          onClick={(event) => {
            event.stopPropagation()
            if (pinned) onUnpin(session.id)
            else onPin(session.id)
          }}
          className={
            PIN_BUTTON_CLASS +
            (pinned ? ' text-[color:var(--text)] [&_svg]:fill-current' : ' text-[color:var(--text-3)]')
          }
        >
          <PinIcon />
        </button>
      </div>
    </div>
  )
}

export function SessionRow({
  session,
  active,
  tone,
  statusLabel,
  previewProjectName = null,
  groupId,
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
  // R162 (card W-E): right-clicking the row retracts an open preview card —
  // with or without the custom menu (a bare row's native menu too).
  const previews = useSessionPreviewGroup()
  // R163 (card W-F): the sidebar's drag controller; the disabled default
  // makes bare rows inert.
  const drag = useSessionDragController()

  // Cherry #18700: while a rename is active anywhere, drags are disabled
  // list-wide — the row publishes its editor state to the controller.
  useEffect(() => {
    drag.setRenamingActive(renaming)
    return () => {
      drag.setRenamingActive(false)
    }
  }, [drag, renaming])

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
    // Card W-F (R163): the editor is an excluded drag zone, and a rename
    // active anywhere disables drags list-wide (the effect below).
    return (
      <div data-renaming="true" data-no-dnd="true" className="flex h-8 items-center gap-2 px-2">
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
  const openMenuFromKeyboard = (event: KeyboardEvent<HTMLDivElement>) => {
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

  // Card W-F (R163): the insertion caret rides THIS row when the sidebar's
  // drag machine would insert at one of its edges.
  const caret = drag.caret !== null && drag.caret.sessionId === session.id ? drag.caret.edge : null

  // Card V-H (specs/web R158 amendment; Cherry `TopicListBody` renders its
  // row a non-button element): the row is the house div[role=button] row —
  // a real <button> could not carry the pin <button> as a child (no button
  // inside a button). Enter / Space activate it only when the row itself is
  // focused (settings/providers/list/row.tsx house guard), the menu
  // keyboard path stays open for keys that bubble from anywhere in the row,
  // and aria-current / the right-click menu behave exactly as before.
  // Card W-F (R163): the whole row is the drag handle — pointerdown arms the
  // sidebar's machine (excluded zones checked there); Ctrl/⌘+Arrow moves the
  // focused row one place within its own group (persisted like a drop; the
  // column has no aria-live region, so the move gets none).
  const row = (
    <div
      role="button"
      tabIndex={0}
      data-part="session-row"
      data-session-id={session.id}
      data-pinned={session.pinned ? 'true' : undefined}
      data-archived={session.archived ? 'true' : undefined}
      data-dragging={drag.activeId === session.id ? 'true' : undefined}
      aria-current={active ? 'page' : undefined}
      onClick={() => onSelect(session.id)}
      onContextMenu={previews.reset}
      onPointerDown={(event) => {
        if (groupId === undefined) return
        drag.begin(event, { sessionId: session.id, groupId, pinned: session.pinned, order: session.order })
      }}
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
          if (event.currentTarget !== event.target) return
          event.preventDefault()
          drag.moveOne(session.id, event.key === 'ArrowUp' ? -1 : 1)
          return
        }
        if (event.key === 'Enter' || event.key === ' ') {
          if (event.currentTarget !== event.target) return
          event.preventDefault()
          onSelect(session.id)
          return
        }
        if (menuStyle !== 'native') openMenuFromKeyboard(event)
      }}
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
      {caret !== null ? (
        // Card W-F (R163): the insertion caret — a 2px --accent line on the
        // row edge the drop would land at (Cherry shows an overlay; the
        // house alternative is the caret).
        <span
          aria-hidden="true"
          data-part="session-drag-caret"
          data-caret-edge={caret}
          className="pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-full bg-[color:var(--accent)]"
          style={caret === 'above' ? { top: -1 } : { bottom: -1 }}
        />
      ) : null}
      <SessionLeadingSlot />
      {/* Card W-E (R162): the preview trigger wraps ONLY the title span —
          the trigger adds no DOM node, so the row anatomy, its accessible
          name and the title's truncation classes stay byte-identical. */}
      <SessionPreview sessionId={session.id} session={session} title={title} projectName={previewProjectName}>
        <span className={active ? 'min-w-0 flex-1 truncate font-medium' : 'min-w-0 flex-1 truncate'}>{title}</span>
      </SessionPreview>
      {/* Card V-E/V-H: the pin joins the trailing group BEFORE the status
          marker's slot, so the marker keeps its position while the 0fr→1fr
          reserve expands and only the title's truncation gives way; the
          wrapper's constant -ml-2 cancels the row's gap while collapsed. */}
      <SessionPinSlot session={session} active={active} onPin={onPin} onUnpin={onUnpin} />
      <SessionRowStatus tone={tone} label={statusLabel} />
    </div>
  )

  if (menuStyle === 'native') return row

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{row}</ContextMenuTrigger>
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
