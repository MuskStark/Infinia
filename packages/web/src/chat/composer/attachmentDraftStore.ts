// Attachment draft store 〔2026-12-13 补 · 代码审查〕: the composer's chips
// used to be component-local state, so switching sessions (the composer is
// keyed per session, specs/web R104) threw away picked files mid-upload.
// One module-level store keeps the whole attachment draft per session key —
// the new-session page shares the 'new' key with the text draft — so the
// chips (upload and reference), the picked Files, the in-flight abort
// handles and the server attachment ids all survive a session switch. UI
// state only: the server never sees a draft until the message is sent.
//
// Lifecycle: the mounted ChatComposer starts and aborts uploads; on unmount
// it aborts every in-flight upload of its key and marks those chips failed
// (the File stays, so coming back offers retry). A finished upload's
// attachment id lands in the draft and rides the next message.
import { create } from 'zustand'

import type { ComposerChip } from './AttachmentChips.js'

/** One session's unsent attachments (upload + reference chips) and handles. */
export interface AttachmentDraft {
  chips: ComposerChip[]
  /** The picked File per upload chip key (retries re-send the same file). */
  files: Map<string, File>
  /** The in-flight upload handles; absent once settled or aborted+removed. */
  aborts: Map<string, AbortController>
  /** The server attachment id per done upload chip key. */
  attachmentIds: Map<string, string>
  nextKey: number
}

export const EMPTY_ATTACHMENT_DRAFT: AttachmentDraft = {
  chips: [],
  files: new Map(),
  aborts: new Map(),
  attachmentIds: new Map(),
  nextKey: 0,
}

interface AttachmentDraftStore {
  drafts: Readonly<Record<string, AttachmentDraft>>
  /** Replaces one key's draft (the single mutation entry point). */
  update(key: string, next: (draft: AttachmentDraft) => AttachmentDraft): void
}

export const useAttachmentDraftStore = create<AttachmentDraftStore>()((set) => ({
  drafts: {},
  update: (key, next) => {
    set((state) => {
      const current = state.drafts[key] ?? EMPTY_ATTACHMENT_DRAFT
      return { drafts: { ...state.drafts, [key]: next(current) } }
    })
  },
}))

/** Reads one key's draft (the shared empty instance when none exists). */
export function attachmentDraftOf(
  drafts: Readonly<Record<string, AttachmentDraft>>,
  key: string,
): AttachmentDraft {
  return drafts[key] ?? EMPTY_ATTACHMENT_DRAFT
}

/** Test isolation: drops every attachment draft. */
export function resetAttachmentDraftsForTests(): void {
  useAttachmentDraftStore.setState({ drafts: {} })
}
