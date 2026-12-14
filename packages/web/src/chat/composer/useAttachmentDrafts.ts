// The composer's attachment-draft hook 〔2026-12-13 补 · 代码审查〕: wraps
// the module-level attachmentDraftStore for one session key. The draft
// (chips, picked Files, abort handles, server attachment ids) survives
// session switches; the mounted composer starts and aborts uploads — on
// unmount every in-flight upload of the key is aborted and marked failed,
// with the File kept so coming back offers retry.
import { useEffect, useMemo } from 'react'
import type { Attachment } from '@infinia/v2-protocol'

import type { ComposerChip, ReferenceChip, UploadChip } from './AttachmentChips.js'
import {
  attachmentDraftOf,
  useAttachmentDraftStore,
  type AttachmentDraft,
} from './attachmentDraftStore.js'
import type { AttachmentUploader } from './xhrUpload.js'

export interface AttachmentDraftsApi {
  /** The full draft record (files, aborts, ids) for advanced reads. */
  draftState: AttachmentDraft
  /** All chips in insertion order (upload + reference). */
  chips: ComposerChip[]
  /** Just the reference chips. */
  references: ReferenceChip[]
  addFiles(files: readonly File[]): void
  retryUpload(key: string): void
  /** Removes any chip; a done upload's server file is DELETEd (R28). */
  removeChip(key: string): void
  removeReference(key: string): void
  /** Appends a reference chip for a confirmed @ / / panel pick. */
  addReference(item: { label: string; id: string }): string
  /** Drops the sent chips (done uploads and all references). */
  clearSentChips(): void
}

export function useAttachmentDrafts(
  draftKey: string,
  resolveUploader: AttachmentUploader,
  onDeleteUpload: (attachmentId: string) => void,
): AttachmentDraftsApi {
  const drafts = useAttachmentDraftStore((state) => state.drafts)
  const update = useAttachmentDraftStore((state) => state.update)
  const draftState = attachmentDraftOf(drafts, draftKey)
  const chips = draftState.chips
  const references = useMemo(
    () => chips.filter((chip): chip is ReferenceChip => chip.kind === 'reference'),
    [chips],
  )

  const patchChip = (key: string, patch: Partial<UploadChip>): void => {
    update(draftKey, (draft) => ({
      ...draft,
      chips: draft.chips.map((chip) =>
        chip.key === key && chip.kind === 'upload' ? { ...chip, ...patch } : chip,
      ),
    }))
  }

  const startUpload = (key: string, file: File): void => {
    const controller = new AbortController()
    update(draftKey, (draft) => {
      const files = new Map(draft.files)
      files.set(key, file)
      const aborts = new Map(draft.aborts)
      aborts.set(key, controller)
      return { ...draft, files, aborts }
    })
    patchChip(key, { state: 'uploading', percent: 0 })
    resolveUploader
      .upload(file, {
        signal: controller.signal,
        onUploadProgress: (percent) => {
          patchChip(key, { percent })
        },
      })
      .then((attachment: Attachment) => {
        update(draftKey, (draft) => {
          const attachmentIds = new Map(draft.attachmentIds)
          attachmentIds.set(key, attachment.id)
          return { ...draft, attachmentIds }
        })
        patchChip(key, { state: 'done', percent: 100 })
      })
      .catch(() => {
        update(draftKey, (draft) => {
          const attachmentIds = new Map(draft.attachmentIds)
          attachmentIds.delete(key)
          return { ...draft, attachmentIds }
        })
        patchChip(key, { state: 'failed', percent: 0 })
      })
      .finally(() => {
        update(draftKey, (draft) => {
          if (!draft.aborts.has(key)) return draft
          const aborts = new Map(draft.aborts)
          aborts.delete(key)
          return { ...draft, aborts }
        })
      })
  }

  const addFiles = (files: readonly File[]): void => {
    for (const file of files) {
      const key = `up_${draftState.nextKey + 1}`
      update(draftKey, (draft) => ({
        ...draft,
        nextKey: draft.nextKey + 1,
        chips: [
          ...draft.chips,
          { kind: 'upload', key, name: file.name, state: 'uploading', percent: 0 },
        ],
      }))
      startUpload(key, file)
    }
  }

  const retryUpload = (key: string): void => {
    const file = draftState.files.get(key)
    if (file !== undefined) startUpload(key, file)
  }

  const removeChip = (key: string): void => {
    const chip = chips.find((candidate) => candidate.key === key)
    if (chip === undefined) return
    draftState.aborts.get(key)?.abort()
    const attachmentId = draftState.attachmentIds.get(key)
    update(draftKey, (draft) => {
      const files = new Map(draft.files)
      files.delete(key)
      const aborts = new Map(draft.aborts)
      aborts.delete(key)
      const attachmentIds = new Map(draft.attachmentIds)
      attachmentIds.delete(key)
      return {
        ...draft,
        files,
        aborts,
        attachmentIds,
        chips: draft.chips.filter((candidate) => candidate.key !== key),
      }
    })
    // A done upload asks the server to drop the file (R28). A refused DELETE
    // (e.g. 409 UPLOAD_CONFLICT once referenced) still removes the local chip:
    // the composer only needs it gone from the draft.
    if (chip.kind === 'upload' && chip.state === 'done' && attachmentId !== undefined) {
      onDeleteUpload(attachmentId)
    }
  }

  const removeReference = (key: string): void => {
    update(draftKey, (draft) => ({
      ...draft,
      chips: draft.chips.filter((candidate) => candidate.key !== key),
    }))
  }

  const addReference = (item: { label: string; id: string }): string => {
    const key = `ref_${draftState.nextKey + 1}`
    update(draftKey, (draft) => ({
      ...draft,
      nextKey: draft.nextKey + 1,
      chips: [...draft.chips, { kind: 'reference', key, name: item.label, value: item.id }],
    }))
    return key
  }

  const clearSentChips = (): void => {
    update(draftKey, (draft) => {
      const sent = new Set(
        draft.chips
          .filter((chip) => chip.kind === 'upload' && chip.state === 'done')
          .map((chip) => chip.key),
      )
      return {
        ...draft,
        chips: draft.chips.filter((chip) => !(chip.kind === 'upload' && chip.state === 'done')),
        attachmentIds: new Map(
          [...draft.attachmentIds].filter(([key]) => !sent.has(key)),
        ),
      }
    })
  }

  // 〔2026-12-13 补 · 代码审查〕: unmounting (a session switch, leaving the
  // page) aborts this session's in-flight uploads and marks those chips
  // failed — the draft keeps the File, so coming back offers retry.
  useEffect(() => {
    return () => {
      const { drafts: leaving, update: updateStore } = useAttachmentDraftStore.getState()
      const current = attachmentDraftOf(leaving, draftKey)
      if (current.aborts.size === 0) return
      for (const controller of current.aborts.values()) controller.abort()
      updateStore(draftKey, (draft) => ({
        ...draft,
        aborts: new Map<string, AbortController>(),
        chips: draft.chips.map((chip) =>
          chip.kind === 'upload' && chip.state === 'uploading'
            ? { ...chip, state: 'failed', percent: 0 }
            : chip,
        ),
      }))
    }
  }, [draftKey])

  return {
    draftState,
    chips,
    references,
    addFiles,
    retryUpload,
    removeChip,
    removeReference,
    addReference,
    clearSentChips,
  }
}
