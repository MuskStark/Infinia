import type { SessionView } from '@infinia/v2-client'
import { useCallback, useEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'

import { createBottomFollower, type BottomFollower } from '../layout/scroll.js'
import type { TimelineGroup } from './turnGroups.js'

/**
 * The two position behaviours of the message list (card R151 ②), kept apart
 * from the row renderer: sticking to the bottom while the transcript grows
 * (R40), and the 对话锚点 rail that jumps between user messages.
 */

export function useStickToBottom(view: SessionView, listRootRef: RefObject<HTMLDivElement | null>): void {
  const followerRef = useRef<BottomFollower | null>(null)
  if (followerRef.current === null) followerRef.current = createBottomFollower()
  const scrollerRef = useRef<HTMLElement | null>(null)
  const onScrollRef = useRef<(() => void) | null>(null)
  useEffect(() => {
    const scroller = listRootRef.current?.closest('[data-slot="messages"]')
    if (!(scroller instanceof HTMLElement)) return
    if (scrollerRef.current !== scroller) {
      const onScroll = (): void => followerRef.current?.sync(scroller)
      onScrollRef.current = onScroll
      scroller.addEventListener('scroll', onScroll)
      scrollerRef.current = scroller
    }
    if (view.timeline.length > 0) followerRef.current?.follow(scroller)
    return () => {
      if (onScrollRef.current !== null && scrollerRef.current === scroller) {
        scroller.removeEventListener('scroll', onScrollRef.current)
        scrollerRef.current = null
        onScrollRef.current = null
      }
    }
  }, [view, listRootRef])
}

/** 对话导航按钮=对话锚点: one stop per user message; `null` groups = the rail is off. */
export function MessageAnchorRail({
  groups,
  listRootRef,
}: {
  groups: readonly TimelineGroup[] | null
  listRootRef: RefObject<HTMLDivElement | null>
}): ReactNode {
  const { t } = useTranslation()
  // R151 ②: 对话导航按钮=对话锚点 — one stop per user message, rendered as a
  // sticky rail so it stays in view while the transcript scrolls.
  const userStops = useMemo(
    () =>
      (groups ?? []).flatMap((group, index) =>
        group.kind === 'user' ? [{ turnId: group.entry.turnId, text: group.entry.text, index }] : [],
      ),
    [groups],
  )
  const scrollToUserStop = useCallback((stopIndex: number): void => {
    const rows = listRootRef.current?.querySelectorAll('[data-part="user-message"]')
    const target = rows?.[stopIndex]
    if (target instanceof HTMLElement) target.scrollIntoView({ block: 'center' })
  }, [])

  if (userStops.length === 0) return null
  return (
    <div className="sticky top-1/2 h-0 w-full">
      <nav
        data-part="message-anchor-rail"
        aria-label={t('app.chat.messages.anchor.aria')}
        className="absolute right-0 flex -translate-y-1/2 flex-col gap-1.5"
      >
        {userStops.map((stop, stopIndex) => (
          <button
            key={`anchor:${stop.turnId}`}
            type="button"
            data-part="message-anchor"
            aria-label={stop.text === '' ? t('app.chat.title.new') : stop.text}
            onClick={() => {
              scrollToUserStop(stopIndex)
            }}
            className="size-1.5 cursor-pointer rounded-full border-0 bg-[color:var(--text-3)] p-0 transition-colors hover:bg-[color:var(--accent)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
          />
        ))}
      </nav>
    </div>
  )
}
