/*
 * Assistant turn-frame pieces (card F2.3, anatomy revised by card U9 /
 * specs/web R95; visual source Cherry Studio's MessageFrame/MessageHeader —
 * one header per message frame, parts rendered inside in order, AGPL-3.0
 * read-only reference, structure only). The turn frame (MessageList +
 * turnGroups.ts) renders the pieces once per frame:
 *
 * - `AssistantFrameHeader` — 30px round avatar + bold name + muted model
 *   label with a 16px model mark, exactly once at the top of the frame
 *   (specs/web/SPEC.md R95); the stamp `MM/DD HH:mm` fades in on header
 *   hover, Cherry's message-header-info-wrap behaviour;
 * - `AssistantMessage` — one content segment's body: the caller supplies
 *   the parts (reasoning toggles + text nodes) already in chronological
 *   order, plus a blinking caret while this segment streams;
 * - the frame footer (action bar + meta line) lives in MessageFooter.tsx
 *   and replaces the former AssistantStatus (R95 revises R39's status-line
 *   clause: the state phrases survive inside the footer's meta line).
 *
 * Markdown itself is not implemented here — the caller injects
 * `renderMarkdown` (card F2.4 supplies the real one).
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { AppLogo } from '../../app/AppLogo.js'

import { useReducedMotion } from './useReducedMotion.js'

/** Settled state of the frame's turn, computed by the list from the view. */
export type AssistantOutcome = 'streaming' | 'completed' | 'stopped'

export interface AssistantFrameHeaderProps {
  /** Display name beside the mark (the assistant identity, e.g. "Infinia"). */
  name: string
  /** Model label shown next to the name; omitted when unknown. */
  model?: string | undefined
  /** Hover stamp `MM/DD HH:mm` of the frame's settled content; optional. */
  timestampText?: string | undefined
}

/** The frame's single header: avatar + assistant name + model label (R95). */
export function AssistantFrameHeader({
  name,
  model,
  timestampText,
}: AssistantFrameHeaderProps): ReactNode {
  return (
    <div
      data-part="assistant-header"
      className="group/header mb-2 flex items-center gap-2.5"
    >
      <span className="flex size-[30px] flex-none select-none items-center justify-center overflow-hidden rounded-full">
        <AppLogo data-part="assistant-avatar" className="h-[30px] w-[30px]" />
      </span>
      <span className="truncate text-[length:var(--fs-14)] font-semibold leading-5 text-[color:var(--text)]">
        {name}
      </span>
      {model !== undefined && model !== '' ? (
        // Card U-C (Cherry MessageHeader.tsx:241-248): the model label is 12px
        // plain text beside a bare 16px round provider mark — no chip border,
        // no fill.
        <span className="flex min-w-0 shrink items-center gap-1 text-[length:var(--fs-12)] leading-5 text-[color:var(--text-3)]">
          {/* No provider logos in this repo: the app mark stands in for the
              model's round logo badge (reported deviation, specs/web R95). */}
          <span className="flex size-4 flex-none items-center justify-center overflow-hidden rounded-full">
            <AppLogo className="h-3 w-3" />
          </span>
          <span className="truncate" data-part="assistant-model">
            {model}
          </span>
        </span>
      ) : null}
      {timestampText !== undefined && timestampText !== '' ? (
        <span
          data-part="assistant-header-stamp"
          className="text-[10px] leading-none text-[color:var(--text-3)] opacity-0 transition-opacity duration-150 group-hover/header:opacity-100"
        >
          {timestampText}
        </span>
      ) : null}
    </div>
  )
}

export interface AssistantMessageProps {
  /**
   * The segment's body in chronological part order (specs/web R39): the
   * caller maps each part to a reasoning toggle or a Markdown node.
   */
  body: ReactNode
  /**
   * True while THIS segment is the streaming one — the blinking caret rides
   * its body end; earlier segments render without one.
   */
  streaming?: boolean | undefined
}

/** One content segment of a turn frame: body only, no header, no footer. */
export function AssistantMessage({ body, streaming = false }: AssistantMessageProps): ReactNode {
  const reducedMotion = useReducedMotion()
  return (
    // Card U-C (Cherry MessagePartsRenderer.tsx:2273): the frame's rows stack
    // in a 4px-apart flex column (`gap-1`), so the segment carries no margin
    // of its own; the body's line height is Cherry markdown.css's 1.65.
    // Card V-C (audit 1.16, Cherry MessagePartsRenderer.tsx:224-234): while
    // the turn streams the segment is flagged `data-streaming` and carries
    // the block-appear entrance (chat-prefs.css; 300ms ease-out). The class
    // exists only while streaming, so existing content never re-animates on
    // re-render; reduced motion drops it. R152's word fade stays untouched —
    // this animates the block container, the words keep theirs.
    <div
      data-part="assistant-message"
      data-streaming={streaming ? 'true' : undefined}
      className={streaming && !reducedMotion ? 'infinia-block-appear' : undefined}
    >
      <div className="ml-10 text-[length:var(--fs-14)] leading-[1.65] text-[color:var(--text)]">
        {body}
        {streaming ? (
          <span
            aria-hidden="true"
            data-part="stream-cursor"
            className={
              'ml-0.5 inline-block h-[1em] w-[2px] translate-y-[0.15em] bg-[color:var(--text)]' +
              (reducedMotion ? '' : ' animate-pulse')
            }
          />
        ) : null}
      </div>
    </div>
  )
}
