/*
 * The edit-resend editor's attachment draft (specs/web R166, card W-G). The
 * inline editor of the last user message carries the composer's attachment
 * chips: the turn's current attachments prefill as removable chips (rich
 * `{id, name, mediaType}` refs falling back to bare ids, the same union
 * SentChips renders), the 添加附件 entry uploads picked files IMMEDIATELY,
 * and only done ids ride the resend body.
 *
 * The draft is LOCAL component state — unlike the composer's
 * useAttachmentDrafts it does not survive anything: opening the editor
 * re-prefills (reset), cancel/unmount aborts every in-flight upload and the
 * message's real attachments stay untouched. Removal is list-only: a
 * prefilled chip just drops from the resend list and a done upload keeps its
 * server resource (the composer's DELETE-on-remove discipline is not the
 * editor's — nothing here calls HTTP besides the upload itself).
 *
 * The upload rides the composer's seam shape (AttachmentUploader) so tests
 * inject a spy; the default adapts the Api's `uploads.uploadAttachment`
 * (fetch carries no upload progress, so those chips show an indeterminate
 * state — the XHR adapter of xhrUpload.ts exists for exactly this reason but
 * the editor keeps to the plain Api accessor).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AttachmentRef } from '@infinia/v2-client'
import type { Attachment } from '@infinia/v2-protocol'

import type { UploadState } from '../composer/AttachmentChips.js'
import type { AttachmentUploader, UploadOptions } from '../composer/xhrUpload.js'
import { useOptionalApi } from '../session/api.js'

/** A prefilled chip: the turn's own attachment, id known from the start. */
export interface EditExistingChip {
  kind: 'existing'
  key: string
  id: string
  /** Visible label: the ref's name, else the bare id (the SentChips fallback). */
  name: string
  /** False when the label fell back to the bare id. */
  named: boolean
}

/** One picked file walking the composer chip's three states. */
export interface EditUploadChip {
  kind: 'upload'
  key: string
  name: string
  state: UploadState
  /** 0–100 when the uploader reports progress; undefined = indeterminate. */
  percent: number | undefined
  /** The server id, recorded on 201. */
  id: string | undefined
}

export type EditAttachmentChip = EditExistingChip | EditUploadChip

export interface EditAttachmentsApi {
  /** All chips in list order: prefilled first, then the picked uploads. */
  chips: readonly EditAttachmentChip[]
  /** Starts one upload per file, immediately. */
  addFiles(files: readonly File[]): void
  /** Drops any chip from the list; aborts the chip's in-flight upload. */
  removeChip(key: string): void
  /** Retries a failed upload with the kept File. */
  retryUpload(key: string): void
  /**
   * Aborts every in-flight upload and re-seeds the list from `existing` —
   * the open-editor prefill AND the cancel path in one call.
   */
  reset(existing: ReadonlyArray<AttachmentRef | string>): void
  /** The ids that submit: existing ids + done upload ids, in chip order. */
  attachmentIds(): readonly string[]
  /** True while any upload is in flight (the confirm-disable discipline). */
  hasPending: boolean
}

export interface UseEditAttachmentsParams {
  /** Upload adapter override (tests); default: the Api's uploads route. */
  uploader?: AttachmentUploader | undefined
}

/** A bare wire id normalized into the ref shape (the SentChips fallback). */
const refOf = (attachment: AttachmentRef | string): AttachmentRef =>
  typeof attachment === 'string' ? { id: attachment } : attachment

export function useEditAttachments(params: UseEditAttachmentsParams = {}): EditAttachmentsApi {
  const api = useOptionalApi()
  const [chips, setChips] = useState<EditAttachmentChip[]>([])
  const nextKey = useRef(0)
  const filesRef = useRef(new Map<string, File>())
  const abortsRef = useRef(new Map<string, AbortController>())

  const resolveUploader = useMemo<AttachmentUploader | null>(() => {
    if (params.uploader !== undefined) return params.uploader
    if (api === null) return null
    return {
      // fetch has no upload progress: the percent stays undefined and the
      // chip reads indeterminate until it settles.
      upload: (file: File, options?: UploadOptions) =>
        api.uploads.uploadAttachment(file, { signal: options?.signal }),
    }
  }, [params.uploader, api])

  const startUpload = useCallback(
    (key: string, file: File): void => {
      const uploader = resolveUploader
      if (uploader === null) {
        // No Api above (bare preview): the chip reads failed, retry is offered.
        setChips((current) =>
          current.map((chip) =>
            chip.kind === 'upload' && chip.key === key ? { ...chip, state: 'failed' } : chip,
          ),
        )
        return
      }
      const controller = new AbortController()
      abortsRef.current.set(key, controller)
      const patchChip = (patch: Partial<EditUploadChip>): void => {
        setChips((current) =>
          current.map((chip) =>
            chip.kind === 'upload' && chip.key === key ? { ...chip, ...patch } : chip,
          ),
        )
      }
      patchChip({ state: 'uploading' })
      uploader
        .upload(file, {
          signal: controller.signal,
          onUploadProgress: (percent) => {
            patchChip({ percent })
          },
        })
        .then((attachment: Attachment) => {
          abortsRef.current.delete(key)
          patchChip({ state: 'done', percent: 100, id: attachment.id })
        })
        .catch(() => {
          abortsRef.current.delete(key)
          patchChip({ state: 'failed', percent: undefined, id: undefined })
        })
    },
    [resolveUploader],
  )

  const addFiles = useCallback(
    (files: readonly File[]): void => {
      const started: EditUploadChip[] = []
      for (const file of files) {
        const key = `edit_up_${nextKey.current + 1}`
        nextKey.current += 1
        filesRef.current.set(key, file)
        started.push({ kind: 'upload', key, name: file.name, state: 'uploading', percent: undefined, id: undefined })
        startUpload(key, file)
      }
      if (started.length > 0) setChips((current) => [...current, ...started])
    },
    [startUpload],
  )

  const removeChip = useCallback((key: string): void => {
    abortsRef.current.get(key)?.abort()
    abortsRef.current.delete(key)
    filesRef.current.delete(key)
    setChips((current) => current.filter((chip) => chip.key !== key))
  }, [])

  const retryUpload = useCallback(
    (key: string): void => {
      const file = filesRef.current.get(key)
      if (file !== undefined) startUpload(key, file)
    },
    [startUpload],
  )

  const reset = useCallback((existing: ReadonlyArray<AttachmentRef | string>): void => {
    for (const controller of abortsRef.current.values()) controller.abort()
    abortsRef.current = new Map()
    filesRef.current = new Map()
    nextKey.current = 0
    setChips(
      existing.map((attachment, index) => {
        const ref = refOf(attachment)
        return {
          kind: 'existing' as const,
          key: `edit_ex_${index}`,
          id: ref.id,
          name: ref.name ?? ref.id,
          named: ref.name !== undefined,
        }
      }),
    )
  }, [])

  // The composer's unmount discipline: leaving with an in-flight upload
  // aborts it (the editor's list is local state; nothing survives).
  useEffect(() => {
    return () => {
      for (const controller of abortsRef.current.values()) controller.abort()
    }
  }, [])

  const attachmentIds = useCallback((): readonly string[] => {
    return chips.flatMap((chip) => {
      if (chip.kind === 'existing') return [chip.id]
      return chip.state === 'done' && chip.id !== undefined ? [chip.id] : []
    })
  }, [chips])

  const hasPending = chips.some((chip) => chip.kind === 'upload' && chip.state === 'uploading')

  return { chips, addFiles, removeChip, retryUpload, reset, attachmentIds, hasPending }
}

/*
 * The editor chip row — the composer chip's anatomy (ComposerChips in
 * AttachmentChips.tsx) with the editor's own part hook: AttachmentChips.tsx
 * is off-limits to this card and hard-codes data-part="attachment-chip", so
 * the class strings are mirrored here verbatim under
 * data-part="edit-attachment-chip" (specs/web R166).
 */
const CHIP_CLASS =
  'inline-flex h-7 max-w-[24ch] items-center gap-1.5 rounded-[var(--r-pill)] border ' +
  'border-[color:var(--border-strong)] bg-[color:var(--bg-subtle)] px-2.5 ' +
  'text-[length:var(--fs-13)] text-[color:var(--text)]'

const X_CLASS =
  'grid h-4 w-4 flex-none cursor-pointer place-items-center rounded-full border-0 bg-transparent ' +
  'p-0 text-[length:var(--fs-12)] leading-none text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)]'

const ACTION_CLASS =
  'cursor-pointer rounded-[var(--r-sm)] border-0 bg-transparent p-0 ' +
  'text-[length:var(--fs-12)] text-[color:var(--accent)] hover:underline'

export interface EditAttachmentChipsProps {
  chips: readonly EditAttachmentChip[]
  onRemove(key: string): void
  onRetry(key: string): void
}

/** The editor's removable attachment chips (R166), under the textarea. */
export function EditAttachmentChips({ chips, onRemove, onRetry }: EditAttachmentChipsProps): ReactNode {
  const { t } = useTranslation()
  if (chips.length === 0) return null
  return (
    <div
      data-part="edit-attachment-chips"
      role="list"
      aria-label={t('app.chat.attach.chips.aria')}
      className="mt-1.5 flex flex-wrap items-center gap-1.5"
    >
      {chips.map((chip) => {
        const state = chip.kind === 'upload' ? chip.state : 'done'
        const named = chip.kind === 'existing' ? chip.named : true
        return (
          <span
            key={chip.key}
            role="listitem"
            data-part="edit-attachment-chip"
            data-kind={chip.kind}
            data-state={state}
            title={named ? chip.name : t('app.chat.attach.sent.meta')}
            className={CHIP_CLASS}
          >
            <span className="truncate">{chip.name}</span>
            {chip.kind === 'upload' && chip.state === 'uploading' ? (
              <span data-part="chip-progress" className="tabular-nums text-[color:var(--text-3)]">
                {chip.percent !== undefined ? `${chip.percent}%` : '…'}
              </span>
            ) : null}
            {chip.kind === 'upload' && chip.state === 'failed' ? (
              <>
                <span data-part="chip-failed" className="text-[color:var(--danger)]">
                  {t('app.chat.attach.failed')}
                </span>
                <button
                  type="button"
                  data-part="chip-retry"
                  className={ACTION_CLASS}
                  onClick={() => {
                    onRetry(chip.key)
                  }}
                >
                  {t('app.chat.attach.retry')}
                </button>
              </>
            ) : null}
            <button
              type="button"
              data-part="chip-remove"
              aria-label={t('app.chat.attach.remove', { name: chip.name })}
              className={X_CLASS}
              onClick={() => {
                onRemove(chip.key)
              }}
            >
              ×
            </button>
          </span>
        )
      })}
    </div>
  )
}
