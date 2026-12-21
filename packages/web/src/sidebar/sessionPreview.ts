/*
 * Session hover-preview seam (card W-E, specs/web R162 / specs/http R48;
 * Cherry `SessionHoverPreview.tsx` — AGPL-3.0 read-only reference, behaviour
 * and measurements only, the implementation is our own): the pure text
 * derivation, the page-memory fetch cache, and the hover GROUP that keeps
 * exactly one preview card open across the whole sidebar.
 *
 * The group mirrors Cherry's controller, simplified but faithful: a pointer
 * candidate must exist for a delayed Radix open to land (keyboard focus and
 * post-dismissal timers are rejected — hover-only, R162), Escape / window
 * blur / tab-hide / scroll / pointer-down / row removal close now, and a
 * second row's hover moves the single card. Cherry's per-row context-menu
 * registry and its boundary-aware sideOffset (pinned to 12 here) are the
 * dropped refinements — the row's right-click closes the card directly.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { Api, SessionView } from '@infinia/v2-client'

import { sessionViewIsHydrated } from '../chat/session/viewStore.js'

/** The two excerpts the card shows (specs/http R48's response shape). */
export interface PreviewTexts {
  firstUserText: string | null
  lastAssistantText: string | null
}

/** Where a session's snippets come from (R162's data path order). */
export type PreviewTextsSource = 'view' | 'fetch'

/** Code-point cap of each preview field (R48; mirrors the server route). */
const PREVIEW_MAX_CHARS = 200

/** Whitespace-folded, code-point-truncated preview text (R48). */
export function foldPreviewText(raw: string): string {
  const folded = raw.replace(/\s+/g, ' ')
  return [...folded].slice(0, PREVIEW_MAX_CHARS).join('')
}

/**
 * The preview texts of a HYDRATED view fold, derived exactly like the server
 * route (packages/server/src/routes/preview.ts): the first user timeline
 * entry's text and the LAST text part's text (reasoning parts never win);
 * a missing side is null, a present-but-empty side folds to '' and the card
 * omits the line.
 */
export function previewTextsOfView(view: SessionView): PreviewTexts {
  const firstUser = view.timeline.find((entry) => entry.kind === 'user-message')
  let lastAssistant: string | undefined
  for (let index = view.parts.length - 1; index >= 0; index -= 1) {
    const part = view.parts[index]
    if (part !== undefined && part.part === 'text') {
      lastAssistant = part.text
      break
    }
  }
  return {
    firstUserText: firstUser === undefined ? null : foldPreviewText(firstUser.text),
    lastAssistantText: lastAssistant === undefined ? null : foldPreviewText(lastAssistant),
  }
}

/** Which path serves this session's snippets: the hydrated fold first (R162). */
export function previewTextsSource(sessionId: string): PreviewTextsSource {
  return sessionViewIsHydrated(sessionId) ? 'view' : 'fetch'
}

/**
 * `YYYY-MM-DD HH:mm` in the local zone (R162; Cherry's exact `dayjs` format).
 * An unparseable stamp renders empty so the card can drop the value.
 */
export function formatPreviewTime(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`
}

// ─── the lazy fetch + page-memory cache (no persistence; a reload clears) ───

const previewCache = new Map<string, Promise<PreviewTexts>>()

/**
 * The preview texts of a NON-hydrated session (R162): one
 * `GET /api/v1/sessions/:id/preview` per session per page life; a failure
 * resolves to nulls and is cached too (no retry, no toast — the card simply
 * omits the snippet lines).
 */
export function fetchPreviewTexts(api: Api, sessionId: string): Promise<PreviewTexts> {
  const cached = previewCache.get(sessionId)
  if (cached !== undefined) return cached
  const request = api.sessions
    .preview(sessionId)
    .then((preview): PreviewTexts => ({ firstUserText: preview.firstUserText, lastAssistantText: preview.lastAssistantText }))
    .catch((): PreviewTexts => ({ firstUserText: null, lastAssistantText: null }))
  previewCache.set(sessionId, request)
  return request
}

/** Test isolation: clears the page-memory cache. */
export function resetSessionPreviewCacheForTests(): void {
  previewCache.clear()
}

// ─── the hover group (one open card per sidebar) ───

/**
 * The controller every session row's preview trigger talks to. `enter` is
 * ONLY called from pointer events (touch excluded) — that candidate is what
 * makes Radix's delayed open land, which is exactly why keyboard focus and
 * stale timers cannot open the card (R162's hover-only rule).
 */
export interface SessionPreviewGroupValue {
  /** The session whose card is open; null = none. */
  readonly activeId: string | null
  /** The pointer entered this row's title (or the open card). */
  enter(sessionId: string): void
  /** The pointer left; the pending open (if any) must not land. */
  leave(sessionId: string): void
  /** Radix's delayed open/close callback, gated on the pointer candidate. */
  change(sessionId: string, open: boolean): void
  /** The row unmounted (filtered out, deleted) — its card must never outlive it. */
  remove(sessionId: string): void
  /** Escape / window blur / hide / scroll / pointer-down / context menu: close now. */
  reset(): void
}

/**
 * The hover-group controller. Mount it once per sidebar (SessionSidebar) and
 * publish it through {@link sessionPreviewGroupContext}.
 */
export function useSessionPreviewGroupController(): SessionPreviewGroupValue {
  const [activeId, setActiveId] = useState<string | null>(null)
  const candidateRef = useRef<string | null>(null)

  const reset = useCallback(() => {
    candidateRef.current = null
    setActiveId(null)
  }, [])

  // Cherry's document keydown capture: Escape, a window blur or the tab
  // being hidden retracts the card at once (a pending delayed open dies with
  // the candidate).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') reset()
    }
    document.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('blur', reset)
    document.addEventListener('visibilitychange', reset)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('blur', reset)
      document.removeEventListener('visibilitychange', reset)
      reset()
    }
  }, [reset])

  const enter = useCallback((sessionId: string): void => {
    candidateRef.current = sessionId
  }, [])

  const leave = useCallback((sessionId: string): void => {
    if (candidateRef.current === sessionId) candidateRef.current = null
  }, [])

  const change = useCallback((sessionId: string, open: boolean): void => {
    if (open) {
      // Ignore delayed opens after a dismissal, a scroll, or moving to
      // another row (Cherry's candidate check — the no-bounce-back rule).
      if (candidateRef.current !== sessionId) return
      setActiveId(sessionId)
    } else {
      setActiveId((current) => (current === sessionId ? null : current))
    }
  }, [])

  const remove = useCallback((sessionId: string): void => {
    if (candidateRef.current === sessionId) candidateRef.current = null
    setActiveId((current) => (current === sessionId ? null : current))
  }, [])

  return useMemo<SessionPreviewGroupValue>(
    () => ({ activeId, enter, leave, change, remove, reset }),
    [activeId, enter, leave, change, remove, reset],
  )
}

/**
 * The context default is a DISABLED group — a bare SessionRow (tests, chrome
 * without a sidebar) renders its trigger but no card can ever open, exactly
 * like Cherry's `enabled: false`.
 */
const disabledGroup: SessionPreviewGroupValue = {
  activeId: null,
  enter: (): void => {},
  leave: (): void => {},
  change: (): void => {},
  remove: (): void => {},
  reset: (): void => {},
}

export const sessionPreviewGroupContext = createContext<SessionPreviewGroupValue>(disabledGroup)

/** The sidebar's group controller, or the disabled default without a provider. */
export function useSessionPreviewGroup(): SessionPreviewGroupValue {
  return useContext(sessionPreviewGroupContext)
}
