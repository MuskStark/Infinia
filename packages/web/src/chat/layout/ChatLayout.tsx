// Chat page layout (card F2.1 + the F2.14/F2.15 wiring; card U4 aligned the
// column with the Cherry reference, specs/web R84; card U14 / R106 removed
// the collapse half — the list bar hides only on a narrow viewport now;
// card R9.3 / R127 narrowed messages and the composer onto one centred
// column): the session list bar beside the main column of header row +
// message scroll area + composer slot riding that narrow column with the
// AI-generated caption below it, and the workspace details card as the
// right-hand column. The right card is shown while the persisted open flag
// is set and toggled from the header row (R83). The message area and
// composer are slots — F2.3 renders the message list into `messages`, F2.10
// replaces `composer`.
//
// Card U21 (specs/web/SPEC.md R151): three appearance preferences act here —
// 对话列表位置=右侧 renders the list bar after the main column, 宽布局模式
// lifts --chat-w to --content-w-wide, and 拖拽边缘调整对话宽度 adds a drag
// handle on the narrow column's right edge (pointer-drag updates
// chat.narrowWidth live through the chatPrefs store, pointerup persists it
// through the client-group seam; the transcript column and this composer
// column share the same variable, so they stay the same width).
import { useRef, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SandboxLevel } from '@infinia/v2-protocol'

import { ChatHeader, ICON_BUTTON_CLASS } from './ChatHeader.js'
import { ConnectionBanner } from './ConnectionBanner.js'
import { ComposerPlaceholder } from './ComposerPlaceholder.js'
import { ListCollapseIcon } from './icons.js'
import { NARROW_LIST_BAR_QUERY, useMediaQuery } from './listBar.js'
import { useWorkspacePanelOpen } from './workspacePanel.js'
import {
  CHAT_NARROW_DEFAULT_WIDTH,
  CHAT_NARROW_MAX_WIDTH,
  CHAT_NARROW_MIN_WIDTH,
  CHAT_PREF_KEYS,
  useChatPrefsStore,
} from '../../state/chatPrefs.js'
import { useOptionalApi } from '../session/api.js'
import { patchClientKeys } from '../../settings/clientSettings.js'

export interface ChatLayoutProps {
  /** `null` on the new-session page (`/`); only affects data attributes. */
  sessionId: string | null
  title: string
  /** Model id in effect; `null` renders the default-model label. */
  modelLabel: string | null
  /** Sandbox level in effect; `null` hides the entry until a value arrives. */
  sandbox: SandboxLevel | null
  /** Bound workspace name for the header entry; `null` = unbound (R83). */
  workspaceName: string | null
  /**
   * R116 (card P3): the wired workspace entry node; forwarded to the header,
   * replacing its static read-only projection when present.
   */
  workspaceEntry?: ReactNode
  /** The session list bar (SessionSidebar); hidden on a narrow viewport. */
  sidebar?: ReactNode
  /** Scroll-area content (F2.3 slot). Without it the area stays empty. */
  messages?: ReactNode
  /** Composer override (F2.10 slot); defaults to the disabled placeholder. */
  composer?: ReactNode
  /** Live header controls (F2.12); replaces the read-only entries when set. */
  headerControls?: ReactNode
  /** F2.14 session menu node; forwarded to the header action group. */
  sessionMenu?: ReactNode
  /**
   * F2.15 right column content (the workspace details card). Rendered while
   * the persisted open flag is set; the header toggle flips the flag.
   */
  workspacePanel?: ReactNode
}

export function ChatLayout({
  sessionId,
  title,
  modelLabel,
  sandbox,
  workspaceName,
  workspaceEntry,
  sidebar,
  messages,
  composer,
  headerControls,
  sessionMenu,
  workspacePanel,
}: ChatLayoutProps) {
  const { t } = useTranslation()
  const narrow = useMediaQuery(NARROW_LIST_BAR_QUERY)
  const listBarVisible = sidebar !== undefined && !narrow
  const [panelOpen, setPanelOpen] = useWorkspacePanelOpen()
  const panelVisible = workspacePanel !== undefined && panelOpen
  // R151 ②: the three layout preferences read the chatPrefs store so a
  // settings change lands here without reload.
  const wideMode = useChatPrefsStore((state) => state.prefs.wideMode)
  const narrowResizable = useChatPrefsStore((state) => state.prefs.narrowResizable)
  const narrowWidth = useChatPrefsStore((state) => state.prefs.narrowWidth)
  const listOnRight = useChatPrefsStore((state) => state.prefs.chatListPosition) === 'right'
  const setPrefs = useChatPrefsStore((state) => state.setPrefs)
  const api = useOptionalApi()

  // R151 ②: one width override feeds BOTH columns (the transcript's
  // [data-part="message-list"] and this composer column read --chat-w).
  // 宽布局模式 wins; the drag width only applies in the narrow mode.
  const widthOverride = wideMode
    ? 'var(--content-w-wide)'
    : narrowResizable && narrowWidth !== null
      ? `${narrowWidth}px`
      : undefined
  const pageStyle: CSSProperties & { ['--chat-w']?: string } =
    widthOverride === undefined ? {} : { '--chat-w': widthOverride }

  // The drag handle: pointer capture keeps the gesture while the cursor
  // leaves the rail; dragging left widens. Live updates go to the store
  // (instant re-layout); pointerup persists through the client-group seam.
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null)
  const resizeActive = narrowResizable && !wideMode
  const persistWidth = (width: number): void => {
    if (api === null) return
    void patchClientKeys(api, {
      [CHAT_PREF_KEYS.narrowResizable]: true,
      [CHAT_PREF_KEYS.narrowWidth]: width,
    }).catch(() => {})
  }
  const onResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { startX: event.clientX, startWidth: narrowWidth ?? CHAT_NARROW_DEFAULT_WIDTH }
  }
  const onResizePointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (drag === null) return
    const width = Math.min(
      Math.max(drag.startWidth + (drag.startX - event.clientX), CHAT_NARROW_MIN_WIDTH),
      CHAT_NARROW_MAX_WIDTH,
    )
    setPrefs({ narrowWidth: width })
  }
  const onResizePointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (dragRef.current === null) return
    dragRef.current = null
    event.currentTarget.releasePointerCapture(event.pointerId)
    setPrefs({ narrowResizable: true })
    if (narrowWidth !== null) persistWidth(narrowWidth)
  }

  // R83: the right-card toggle rides the header's action group with the
  // ListCollapse glyph (Cherry's 会话详情 entry).
  const workspaceToggle = (
    <button
      type="button"
      data-part="workspace-toggle"
      aria-label={t('app.chat.workspace.togglePanel')}
      aria-pressed={panelOpen}
      onClick={() => {
        setPanelOpen(!panelOpen)
      }}
      className={ICON_BUTTON_CLASS}
    >
      <ListCollapseIcon />
    </button>
  )

  const listBar = listBarVisible ? sidebar : null
  const resizeHandle = resizeActive && !narrow ? (
    <div
      data-part="chat-resize-handle"
      role="separator"
      aria-orientation="vertical"
      aria-label={t('app.chat.layout.resize.aria')}
      onPointerDown={onResizePointerDown}
      onPointerMove={onResizePointerMove}
      onPointerUp={onResizePointerUp}
      // The rail rides the narrow column's right edge: the column is centred
      // and spans min(--chat-w + 3rem, 100%), so the offset from the section
      // edge is half of the leftover — never negative on a squeezed viewport.
      style={{
        right: `max(calc((100% - var(--chat-w, ${CHAT_NARROW_DEFAULT_WIDTH}px) - 3rem) / 2), 0px)`,
      }}
      className="absolute top-0 bottom-0 z-10 w-2 -translate-x-1/2 cursor-col-resize bg-transparent transition-colors hover:bg-[color:var(--bg-hover)]"
    />
  ) : null

  return (
    <div
      data-slot="chat-page"
      data-session-id={sessionId ?? ''}
      data-narrow={narrow ? 'true' : 'false'}
      // R40 (specs/web/SPEC.md): the page is capped at the viewport minus
      // the tab bar, so the height chain is bounded and the messages region
      // below scrolls in its own container — the composer (with the context
      // usage bar) is laid out after it, never painted over the transcript.
      // Card U19 (R119): the cap divides by --app-zoom so the browser
      // CSS-zoom fallback (which resolves dvh unzoomed) keeps the cap inside
      // the clipped shell; --app-zoom is 1 on the desktop shell (window zoom
      // factor there), where the expression is the old one.
      // R126 ④ (card R9.2): the shell's rounded panel also reserves the
      // --shell-inset below the band — the cap subtracts it too.
      className="flex max-h-[calc((100dvh_-_var(--tabbar-h)_-_var(--shell-inset))/var(--app-zoom,1))] min-h-0 min-w-0 flex-1 overflow-hidden"
      style={pageStyle}
    >
      {/* R151 ②: 对话列表位置=右侧 renders the list bar after the main column. */}
      {listOnRight ? null : listBar}
      {/* `chat-stage` is the composer resize cap's measure host (R155: the
          ceiling is half the chat column's height, Cherry's composer stage) —
          V-V real-render fix: measured off the composer's own column the cap
          collapsed to ~3 lines and the handle barely moved. */}
      <section
        data-part="chat-stage"
        className="relative flex min-h-0 min-w-0 flex-1 flex-col"
        aria-label={t('app.chat.main.aria')}
      >
        <ChatHeader
          title={title}
          modelLabel={modelLabel}
          sandbox={sandbox}
          workspaceName={workspaceName}
          workspaceEntry={workspaceEntry}
          controls={headerControls}
          workspaceToggle={workspaceToggle}
          sessionMenu={sessionMenu}
        />
        {/* The stage wrapper is `relative` and holds the scroll region: the
            transcript's floating chrome (the R156 scroll-to-bottom layer)
            anchors to THIS box — its bottom edge is the transcript's bottom,
            just above the composer dock, not the section bottom that sits
            UNDER the z-10 composer wrap. V-V real-render fix: anchored to the
            section the button painted behind the composer and never showed. */}
        <div className="relative min-h-0 min-w-0 flex-1">
          <div
            data-slot="messages"
            role="region"
            aria-label={t('app.chat.messages.label')}
            // R127 ① (card R9.3, replacing R102's padding-on-the-region): the
            // scroll region carries no horizontal padding — the scrollbar sits
            // at the panel's right edge, OUTSIDE the narrow column; the 24px
            // side padding (Cherry's CHAT_SIDE_PADDING_PX = 24, NarrowLayout
            // px-6) lives on the column itself ([data-part="message-list"]
            // above, [data-part="chat-composer-column"] below).
            className="h-full overflow-y-auto"
          >
            {/* 〔2026-12-13 补 · 代码审查〕: the reconnecting banner rides the
                top of the scroll region — non-blocking (pointer-events-none),
                gone the moment the pump is open again. */}
            <ConnectionBanner />
            {messages ?? null}
          </div>
        </div>
        {/* `z-10`: the composer sits above the message scroll area so the
            pop-up menus opened from its toolbar (the 「＋」 menu, which grows
            upward out of the composer) are painted over message content. */}
        <div className="sticky bottom-0 z-10 mt-auto">
          {/* R127 ①② (card R9.3, replacing R84's 520px slot): the composer
              rides the same centred narrow column as the transcript —
              content width --chat-w (800px) + 24px each side; the caption
              below is page chrome, not part of the composer component. */}
          <div data-part="chat-composer-column" className="mx-auto w-full max-w-[calc(var(--chat-w)_+_3rem)] box-border px-6">
            {composer ?? <ComposerPlaceholder />}
          </div>
          <p
            data-part="composer-disclaimer"
            className="pt-1.5 pb-2.5 text-center text-[11px] leading-4 text-[color:var(--text-3)]"
          >
            {t('app.chat.composer.disclaimer')}
          </p>
        </div>
        {resizeHandle}
      </section>
      {listOnRight ? listBar : null}
      {panelVisible ? workspacePanel : null}
    </div>
  )
}
