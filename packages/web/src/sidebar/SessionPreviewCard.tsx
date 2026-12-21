/*
 * The session-row hover preview (card W-E, specs/web R162 / E285; Cherry
 * `SessionHoverPreview.tsx` + `TopicListBody.tsx:280-286` — AGPL-3.0
 * read-only reference, measurements and behaviour only). `SessionPreview` is
 * the HoverCard wrapper the row's TITLE span rides in: controlled by the
 * sidebar's hover group (hover-only — keyboard focus and stale timers never
 * open it), the Cherry delays (open 500 / close 100), right side with a
 * pinned 12px offset (Cherry computes a boundary-aware offset; ours pins).
 * `SessionPreviewCard` is the content: exactly the rows the data really
 * carries — title, project name, model, updated time, the two real
 * snippets — nothing fabricated, an absent side omits its line (R162).
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@infinia/v2-ui'
import type { Api, SessionView } from '@infinia/v2-client'
import type { Session } from '@infinia/v2-protocol'
import type { PointerEvent as ReactPointerEvent, ReactElement, ReactNode } from 'react'

import { SETTINGS_QUERY_KEY } from '../chat/session/queries.js'
import { useOptionalApi } from '../chat/session/api.js'
import { useSessionView } from '../chat/session/viewStore.js'
import {
  fetchPreviewTexts,
  formatPreviewTime,
  previewTextsOfView,
  previewTextsSource,
  useSessionPreviewGroup,
  type PreviewTexts,
} from './sessionPreview.js'

/** Cherry's content measure (`max-w-80 p-3 text-xs break-words`), mapped to
 *  our tokens; the surface overrides the popover defaults like the token
 *  details card does (R156's precedent). */
const CARD_CONTENT_CLASS =
  'w-[320px] max-w-[320px] border-[color:var(--border)] bg-[color:var(--bg)] p-3 ' +
  'text-[length:var(--fs-12)] text-[color:var(--text)] shadow-[var(--shadow-md)] break-words'

const SNIPPET_CLASS = 'truncate text-[color:var(--text-3)]'

export interface SessionPreviewProps {
  /** The row's session id (the group's key — one card per sidebar). */
  sessionId: string
  /** The session the card describes. */
  session: Session
  /** The SAME resolved title the row shows (R41's 新会话 fallback included). */
  title: string
  /** The group's project name; null = the unassigned group omits the line. */
  projectName: string | null
  /** The row's title span — the ONLY thing the trigger wraps (R162). */
  children: ReactElement
}

/**
 * The trigger + card assembly mounted by SessionRow around its title span.
 * Unmounting removes the row's card from the group (filtered out, deleted).
 */
export function SessionPreview({
  sessionId,
  session,
  title,
  projectName,
  children,
}: SessionPreviewProps): ReactNode {
  const group = useSessionPreviewGroup()
  const { remove } = group
  const open = group.activeId === sessionId
  useEffect(() => {
    return () => remove(sessionId)
  }, [remove, sessionId])
  const hover = (event: ReactPointerEvent): void => {
    if (event.pointerType !== 'touch') group.enter(sessionId)
  }
  const leave = (event: ReactPointerEvent): void => {
    if (event.pointerType !== 'touch') group.leave(sessionId)
  }
  return (
    <HoverCard open={open} onOpenChange={(next) => group.change(sessionId, next)} openDelay={500} closeDelay={100}>
      <HoverCardTrigger asChild data-part="session-preview-trigger" onPointerEnter={hover} onPointerLeave={leave}>
        {children}
      </HoverCardTrigger>
      {open ? (
        <HoverCardContent
          side="right"
          sideOffset={12}
          data-part="session-preview-card"
          className={CARD_CONTENT_CLASS}
          onPointerEnter={hover}
          onPointerLeave={leave}
        >
          <SessionPreviewCard session={session} title={title} projectName={projectName} />
        </HoverCardContent>
      ) : null}
    </HoverCard>
  )
}

/** The snippets of a HYDRATED session: live from its view fold (R162). */
function ViewSnippets({ sessionId }: { sessionId: string }): ReactNode {
  const view: SessionView = useSessionView(sessionId)
  return <SnippetLines texts={previewTextsOfView(view)} />
}

/** The snippets of a never-opened session: one lazy preview fetch (R162). */
function FetchedSnippets({ sessionId }: { sessionId: string }): ReactNode {
  const api = useOptionalApi()
  const [texts, setTexts] = useState<PreviewTexts>({ firstUserText: null, lastAssistantText: null })
  useEffect(() => {
    if (api === null) return
    let cancelled = false
    void fetchPreviewTexts(api, sessionId).then((result) => {
      if (!cancelled) setTexts(result)
    })
    return () => {
      cancelled = true
    }
  }, [api, sessionId])
  return <SnippetLines texts={texts} />
}

/** A snippet line renders ONLY for real text — absent and blank sides omit (R162). */
function SnippetLines({ texts }: { texts: PreviewTexts }): ReactNode {
  const first = texts.firstUserText
  const last = texts.lastAssistantText
  return (
    <>
      {first !== null && first.trim() !== '' ? (
        <span data-part="session-preview-first-user" className={SNIPPET_CLASS}>
          {first}
        </span>
      ) : null}
      {last !== null && last.trim() !== '' ? (
        <span data-part="session-preview-last-assistant" className={SNIPPET_CLASS}>
          {last}
        </span>
      ) : null}
    </>
  )
}

/**
 * The 跟随默认（<默认模型名>） line (R162): the SAME i18n key the picker uses,
 * fed by the same settings query the picker dedupes on (no second fetch in
 * the real app). Mounted ONLY with an Api — bare chrome (tests without the
 * provider stack) has no QueryClient, so the hook must never run there.
 */
function FollowDefaultModelLine({ api }: { api: Api }): ReactNode {
  const { t } = useTranslation()
  const settingsQuery = useQuery({
    queryKey: SETTINGS_QUERY_KEY,
    queryFn: ({ signal }) => api.settings.getSettings({ signal }),
  })
  const defaultModelId = settingsQuery.data?.chat.defaultModelId ?? null
  if (defaultModelId === null) return null
  return (
    <span data-part="session-preview-model" className="text-[color:var(--text-3)]">
      {t('app.chat.picker.model.followDefaultWith', { model: defaultModelId })}
    </span>
  )
}

export interface SessionPreviewCardProps {
  session: Session
  /** The SAME resolved title the row shows (R41's 新会话 fallback included). */
  title: string
  /** The group's project name; null = the unassigned group omits the line. */
  projectName: string | null
}

/** The card contents, top to bottom (E285): title, project, model, time, snippets. */
export function SessionPreviewCard({ session, title, projectName }: SessionPreviewCardProps): ReactNode {
  const { t } = useTranslation()
  const api = useOptionalApi()
  const updatedAt = formatPreviewTime(session.updatedAt)
  const source = previewTextsSource(session.id)
  return (
    <div data-part="session-preview-body" className="flex w-full flex-col gap-0.5 text-left">
      <span data-part="session-preview-title" className="truncate font-medium">
        {title}
      </span>
      {projectName !== null ? (
        <span data-part="session-preview-project" className="text-[color:var(--text-3)]">
          {projectName}
        </span>
      ) : null}
      {/* Model line: the override id (display names are NOT resolved here),
          or the follow-default copy against the configured default, or
          nothing (R162). */}
      {session.model !== null ? (
        <span data-part="session-preview-model" className="text-[color:var(--text-3)]">
          {session.model}
        </span>
      ) : api !== null ? (
        <FollowDefaultModelLine api={api} />
      ) : null}
      {updatedAt !== '' ? (
        <span data-part="session-preview-updated" className="text-[color:var(--text-3)]">
          {t('app.sidebar.preview.updated', { time: updatedAt })}
        </span>
      ) : null}
      {source === 'view' ? <ViewSnippets sessionId={session.id} /> : <FetchedSnippets sessionId={session.id} />}
    </div>
  )
}
