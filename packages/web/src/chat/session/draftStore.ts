// Composer draft store (card F2.2 ↔ F2.10 seam). One zustand store keeps
// the not-yet-sent text per session id; the new-session page uses the
// 'new' key until a real session id exists. UI state only — the server
// never sees drafts; the composer card (F2.10) reads and clears them.
import { create } from 'zustand'

/** Draft key for the new-session page (`/`), where no session id exists. */
export const NEW_SESSION_DRAFT_ID = 'new'

export interface DraftStore {
  /** Draft text per session id ('new' = the new-session page). */
  drafts: Readonly<Record<string, string>>
  /** Replaces the draft of one session. */
  setDraft(sessionId: string, text: string): void
  /** Drops the draft of one session (sent or discarded). */
  clearDraft(sessionId: string): void
}

export const useDraftStore = create<DraftStore>()((set) => ({
  drafts: {},
  setDraft: (sessionId, text) => {
    set((state) => ({ drafts: { ...state.drafts, [sessionId]: text } }))
  },
  clearDraft: (sessionId) => {
    set((state) => {
      const next = { ...state.drafts }
      delete next[sessionId]
      return { drafts: next }
    })
  },
}))

/** Reads one session's draft (empty string when none was written). */
export function draftOf(drafts: Readonly<Record<string, string>>, sessionId: string): string {
  return drafts[sessionId] ?? ''
}

/** Test isolation: drops every draft. */
export function resetDraftsForTests(): void {
  useDraftStore.setState({ drafts: {} })
}
