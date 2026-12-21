/*
 * Prompt-suggestion state machine (specs/web R161, card W-D; Cherry
 * useAgentPromptSuggestion.ts — AGPL-3.0 read-only reference, behaviour and
 * values): after an idle, hydrated session whose last timeline entry is a
 * completed assistant message, with an empty draft and the setting on, ask
 * POST …/suggest once per turn key and show the answer as ghost text.
 *
 * Discipline (the spec's): one request per turn key — a key already
 * attempted (success OR failure) never re-requests until the key changes, a
 * new last-entry key resets, Tab/Escape/any draft edit dismiss the CURRENT
 * key, an in-flight request aborts on key change / session change /
 * unmount / the 10-second cap, and every failure is silent (no toast, no
 * state — the key still counts as attempted so a flaky failure cannot
 * loop). The ≤120-character/trim contract is the server's (specs/http R47);
 * an empty answer is no suggestion.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { SessionStatus, SessionView } from '@infinia/v2-client'

/** The client-side timeout cap; the server sets no deadline of its own. */
export const PROMPT_SUGGESTION_TIMEOUT_MS = 10_000

export interface PromptSuggestionParams {
  /** The routed session id; `null` (new-session page) never suggests. */
  sessionId: string | null
  /** The session's draft; non-empty is not eligible (no ghost over text). */
  draft: string
  /** The folded SessionView (statuses include the view-only 'cancelled'). */
  view: SessionView
  /** The replay boundary flag (specs/web R24): no request mid-replay. */
  hydrated: boolean
  /** prefs.promptSuggestion — off means never request, never show. */
  enabled: boolean
  /** The client suggest call; resolves with the server text ('' = none). */
  fetchSuggestion: (sessionId: string, signal: AbortSignal) => Promise<string>
}

export interface PromptSuggestionState {
  /** The ghost text; '' hides the overlay (and restores the placeholder). */
  text: string
  /** Dismisses the current turn's suggestion (Tab accept, Escape, edit). */
  dismiss: () => void
}

/** 'cancelled' is a view-layer status; the composer treats it like idle. */
function isSettledIdle(status: SessionStatus): boolean {
  return status === 'idle' || status === 'cancelled'
}

/**
 * The turn key of the eligible tail (the card's `sessionId + ':' +
 * lastEntryKey`, the turn id when the entry carries one): stable per
 * completed assistant message, so one key = one attempt per turn.
 */
function turnKeyOf(sessionId: string, view: SessionView): string | undefined {
  const tail = view.timeline[view.timeline.length - 1]
  if (tail === undefined || tail.kind !== 'message') return undefined
  return `${sessionId}:message:${tail.messageId}`
}

export function usePromptSuggestion({
  sessionId,
  draft,
  view,
  hydrated,
  enabled,
  fetchSuggestion,
}: PromptSuggestionParams): PromptSuggestionState {
  const [dismissedKey, setDismissedKey] = useState<string | undefined>(undefined)
  const [result, setResult] = useState<{ key: string; text: string } | undefined>(undefined)
  const attemptedRef = useRef<string | undefined>(undefined)

  const key = sessionId !== null ? turnKeyOf(sessionId, view) : undefined
  const eligible =
    sessionId !== null &&
    hydrated &&
    enabled &&
    draft === '' &&
    isSettledIdle(view.status) &&
    view.turnId === null &&
    key !== undefined

  // The fetcher rides a ref so callers may pass an inline closure without
  // making it an effect dependency (identity, not value, would re-run it).
  const fetchRef = useRef(fetchSuggestion)
  fetchRef.current = fetchSuggestion

  // Any draft edit dismisses the CURRENT key — the ghost never comes back
  // for this turn, even after the draft clears again.
  const previousDraftRef = useRef(draft)
  useEffect(() => {
    const edited = previousDraftRef.current !== draft && draft !== ''
    previousDraftRef.current = draft
    if (edited && key !== undefined) setDismissedKey(key)
  }, [draft, key])

  useEffect(() => {
    if (sessionId === null || key === undefined) return
    if (!eligible || attemptedRef.current === key || dismissedKey === key) return
    let discarded = false
    let controller: AbortController | null = null
    let timeoutId: ReturnType<typeof setTimeout> | null = null
    // Start on the next task (Cherry's setTimeout(0)): a key whose effect is
    // cleaned before the task — StrictMode's double mount, an instant key
    // change — never counts as attempted.
    const startId = setTimeout(() => {
      if (discarded) return
      attemptedRef.current = key
      controller = new AbortController()
      timeoutId = setTimeout(() => {
        controller?.abort()
      }, PROMPT_SUGGESTION_TIMEOUT_MS)
      fetchRef
        .current(sessionId, controller.signal)
        .then((text) => {
          if (!discarded && text !== '') setResult({ key, text })
        })
        .catch(() => {
          // Silent per the spec: no toast, no state, no retry — and the key
          // stays attempted, so a flaky failure cannot loop.
        })
        .finally(() => {
          if (timeoutId !== null) clearTimeout(timeoutId)
        })
    }, 0)
    return () => {
      discarded = true
      clearTimeout(startId)
      if (timeoutId !== null) clearTimeout(timeoutId)
      controller?.abort()
    }
  }, [eligible, key, dismissedKey, sessionId])

  // Dismissal binds to the key: the dismissed turn's result never shows
  // again (Tab/Escape/a draft edit), a new turn's key starts fresh.
  const dismissed = key !== undefined && dismissedKey === key
  const text = eligible && !dismissed && result !== undefined && result.key === key ? result.text : ''
  const dismiss = (): void => {
    if (key !== undefined) setDismissedKey(key)
  }
  return { text, dismiss }
}

/** Arguments of {@link handleSuggestionKeyDown}. */
export interface SuggestionKeyArgs {
  /** The visible ghost text ('' = nothing to act on). */
  text: string
  /** The ghost only coexists with an empty draft. */
  draftEmpty: boolean
  /** The @// trigger panel consumes its keys first (panel-first order). */
  panelOpen: boolean
  /** IME composition swallows everything (Composer's guard also runs). */
  composing: boolean
  /** Tab/ArrowRight accept: puts the suggestion text into the draft. */
  accept: (text: string) => void
  /** Escape (and accept) dismiss the current turn. */
  dismiss: () => void
}

/**
 * The textarea keys while a suggestion is visible (Cherry
 * ComposerSurfaceRuntime.tsx:1898-1930): Tab or ArrowRight (LTR only — the
 * RTL ArrowLeft branch is dropped, our UI is LTR-only) accepts;
 * Escape dismisses; both preventDefault + stopPropagation so no other
 * handler reacts. Returns true when the key was handled.
 */
export function handleSuggestionKeyDown(
  event: KeyboardEvent<HTMLTextAreaElement>,
  args: SuggestionKeyArgs,
): boolean {
  if (args.text === '' || !args.draftEmpty || args.panelOpen || args.composing) return false
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    args.dismiss()
    return true
  }
  if (
    (event.key === 'Tab' || event.key === 'ArrowRight') &&
    !event.shiftKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey
  ) {
    event.preventDefault()
    event.stopPropagation()
    args.accept(args.text)
    args.dismiss()
    return true
  }
  return false
}
