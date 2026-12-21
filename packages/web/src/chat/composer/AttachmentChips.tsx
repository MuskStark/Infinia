/*
 * Attachment chips (card F2.11; visual source the ui-v1 mockup (archived outside the repository) `.chip`;
 * sent attachments realigned by card U-D to Cherry Studio's MessageAttachments
 * cards — messages/frame/MessageAttachments.tsx, AGPL-3.0 read-only reference,
 * measurements only):
 *
 * - `ComposerChips` — the live chips inside the composer card. An upload chip
 *   walks three states: `uploading` (name + percent from `upload.onprogress`),
 *   `done` (removable; removal asks the shell to DELETE /uploads/:id), and
 *   `failed` (removable + retryable). Reference chips (`@` files, `/` skills)
 *   are done-the-moment-they-are-added and only removable.
 * - `SentChips` — the read-only attachment cards the F2.3 bubble renders
 *   above a sent message from `SessionView`'s user-message
 *   `attachmentDetails` (card V-F: the rich `{id, name?, mediaType?}` refs —
 *   the send route enriches each id from the upload store, so the cards show
 *   the real name and the mediaType meta line; bare ids from old sessions or
 *   replayed logs fall back to the id + the generic label). 288px cards with
 *   a 40px file-type icon, the 14px name and a muted 12px meta line.
 *
 * Pure display: every mutation is a callback; nothing here calls HTTP.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AttachmentRef } from '@infinia/v2-client'

import { FileIcon } from '../messages/icons.js'

/** The three upload states of one composer attachment chip. */
export type UploadState = 'uploading' | 'done' | 'failed'

export interface UploadChip {
  kind: 'upload'
  /** Stable local key (not the server attachment id — that arrives on 201). */
  key: string
  name: string
  state: UploadState
  /** 0–100 while uploading; 100 once done. */
  percent: number
}

/** A `@` workspace file or `/` skill reference kept in the composer. */
export interface ReferenceChip {
  kind: 'reference'
  key: string
  name: string
  /** What the chip stands for; sent in the message's `mentions` field. */
  value: string
}

export type ComposerChip = UploadChip | ReferenceChip

export interface ComposerChipsProps {
  chips: readonly ComposerChip[]
  onRemove(key: string): void
  onRetry(key: string): void
}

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

function RemoveButton({ label, onRemove }: { label: string; onRemove: () => void }): ReactNode {
  return (
    <button type="button" data-part="chip-remove" aria-label={label} className={X_CLASS} onClick={onRemove}>
      ×
    </button>
  )
}

export function ComposerChips({ chips, onRemove, onRetry }: ComposerChipsProps): ReactNode {
  const { t } = useTranslation()
  if (chips.length === 0) return null
  return (
    <div
      data-part="composer-chips"
      role="list"
      aria-label={t('app.chat.attach.chips.aria')}
      className="mb-1.5 flex flex-wrap items-center gap-1.5"
    >
      {chips.map((chip) => (
        <span
          key={chip.key}
          role="listitem"
          data-part="attachment-chip"
          data-kind={chip.kind}
          data-state={chip.kind === 'upload' ? chip.state : 'done'}
          data-upload-percent={chip.kind === 'upload' ? chip.percent : undefined}
          className={CHIP_CLASS}
        >
          <span className="truncate" title={chip.name}>
            {chip.name}
          </span>
          {chip.kind === 'upload' && chip.state === 'uploading' ? (
            <span data-part="chip-progress" className="tabular-nums text-[color:var(--text-3)]">
              {chip.percent}%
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
          <RemoveButton
            label={t('app.chat.attach.remove', { name: chip.name })}
            onRemove={() => {
              onRemove(chip.key)
            }}
          />
        </span>
      ))}
    </div>
  )
}

export interface SentChipsProps {
  /**
   * The attachment refs of a user-message timeline entry (card V-F): the
   * rich `{id, name?, mediaType?}` shape; a bare string id stays legal for
   * old sessions and replayed logs and reads as the name fallback.
   */
  attachments: ReadonlyArray<AttachmentRef | string>
}

/**
 * One sent attachment card (Cherry MessageAttachments, card U-D): 288px wide,
 * 16px radius, muted ground, 12px padding, a 40px file-type icon slot, the
 * 14px name and the muted 12px meta line. Card V-F: a rich ref shows the
 * real name and the mediaType in the meta line; a bare id keeps today's
 * id-as-name with the generic attachment label.
 */
const SENT_CARD_CLASS =
  'flex w-72 max-w-full items-center gap-3 rounded-[16px] bg-[color:var(--bg-muted)] p-3 text-left'

const SENT_ICON_CLASS =
  'flex size-10 flex-none items-center justify-center text-[color:var(--text-2)]'

/** A bare wire id normalized into the ref shape (the name/meta fallbacks). */
const refOf = (attachment: AttachmentRef | string): AttachmentRef =>
  typeof attachment === 'string' ? { id: attachment } : attachment

/** Read-only attachment cards above a sent user bubble. */
export function SentChips({ attachments }: SentChipsProps): ReactNode {
  const { t } = useTranslation()
  if (attachments.length === 0) return null
  return (
    <div data-part="sent-chips" role="list" aria-label={t('app.chat.attach.sent.aria')} className="flex w-full flex-wrap items-center justify-end gap-1.5">
      {attachments.map((attachment) => {
        const ref = refOf(attachment)
        const label = ref.name ?? ref.id
        return (
          <span
            key={ref.id}
            role="listitem"
            data-part="sent-chip"
            className={SENT_CARD_CLASS}
            title={label}
          >
            <span aria-hidden="true" className={SENT_ICON_CLASS}>
              <FileIcon className="h-6 w-6" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[length:var(--fs-14)] text-[color:var(--text)]">
                {label}
              </span>
              <span className="mt-0.5 block truncate text-[length:var(--fs-12)] text-[color:var(--text-3)]">
                {ref.mediaType ?? t('app.chat.attach.sent.meta')}
              </span>
            </span>
          </span>
        )
      })}
    </div>
  )
}
