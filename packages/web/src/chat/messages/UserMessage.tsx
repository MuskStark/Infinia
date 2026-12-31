/*
 * User chat message (card F2.3; anatomy revised by card U9 / specs/web R95,
 * visual source Cherry Studio's UserBubbleMessage + MessageUserLayout and the
 * real screenshot the Cherry Studio reference screenshot (archived outside the repository) — AGPL-3.0
 * read-only reference, structure only): a right-aligned grey rounded bubble
 * with no name, a 30px round avatar on its outer side, and a hover footer
 * under the bubble carrying the stamp and the R96 action bar (copy · edit ·
 * regenerate · delete; edit is the wired F2.13 entry — the inline editor with
 * the truncation warning, 截断并重发 hands the text to the injected callback,
 * the page owns the POST and its failure toast, 取消 restores the bubble).
 * The attachment/reference chip area is a slot — card F2.11 fills it.
 *
 * Card U21 (specs/web/SPEC.md R151): the 消息设置 card's preferences act here —
 * 消息样式 简洁 drops the bubble frame, 默认展开长用户消息 shows long messages
 * in full (off = collapsed behind an 展开 toggle), and Markdown 渲染输入消息
 * swaps the raw text for the caller-supplied Markdown body node.
 *
 * Card W-G (specs/web R166): the editor carries the composer's attachment
 * chips — the turn's current attachments prefill as removable chips
 * (editAttachmentRefs), the 添加附件 entry uploads through the same
 * AttachmentUploader seam, only done ids ride the resend body, and cancel
 * aborts the editor's in-flight uploads (useEditAttachments; the page owns
 * the POST).
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AttachmentRef } from '@infinia/v2-client'

import { useOptionalPlatform } from '../../platform/PlatformProvider.js'
import { USER_MESSAGE_COLLAPSE_CHARS, useChatPrefsStore } from '../../state/chatPrefs.js'
import type { AttachmentUploader } from '../composer/xhrUpload.js'
import { PersonIcon } from './icons.js'
import { ActionBar } from './MessageFooter.js'
import { EditAttachmentChips, useEditAttachments } from './useEditAttachments.js'

export interface UserMessageProps {
  /** The message text the user sent. */
  text: string
  /**
   * R171〔2026-12-30 补 · 安全审查〕: the turn began with no user input — a
   * background-task completion wake (`turn.started` input
   * `origin:"notification"`, specs/turn R42). Renders the entry as a
   * notification (`data-notification="true"` plus the i18n label row above
   * the bubble) instead of an ordinary typed message.
   */
  notification?: boolean | undefined
  /**
   * Slot above the bubble for attachment and reference chips (card F2.11).
   * Left empty until that card lands.
   */
  attachments?: ReactNode
  /** Offers the wired edit action in the hover bar (last message, idle). */
  editable?: boolean | undefined
  /** specs/http R43: the wired regenerate entry (last message, idle session). */
  regenerable?: boolean | undefined
  /**
   * Confirms the edit; the caller owns the request and its failure handling.
   * R166: the second argument is the editor's attachment list — the prefilled
   * ids minus removed plus the newly uploaded done ids, in list order.
   */
  onEditResend?: ((text: string, attachments: readonly string[]) => void) | undefined
  /** specs/http R43: confirms the regenerate (rewind + re-answer the same input). */
  onRegenerate?: (() => void) | undefined
  /** While the edit request is in flight both editor buttons disable. */
  editPending?: boolean | undefined
  /**
   * R166: the turn's current attachment refs (rich `{id, name, mediaType}` or
   * bare ids — the same union SentChips renders); they prefill the editor's
   * removable chips. Omit for a text-only edit.
   */
  editAttachmentRefs?: ReadonlyArray<AttachmentRef | string> | undefined
  /** R166: upload adapter override (tests); default: the Api's uploads route. */
  editUploader?: AttachmentUploader | undefined
  /**
   * The shared message rhythm (card U-C; Cherry MessageFrame `pt-2.5 pb-0`):
   * every message carries a 10px top padding and no bottom margin, so the
   * gap between two messages stacks to 20px. The transcript's first message
   * skips it and stays flush at the list's own top padding.
   */
  firstInList?: boolean | undefined
  /** Hover-bar stamp `MM/DD HH:mm`; omitted when the entry carries no time. */
  timestampText?: string | undefined
  /** Clipboard seam for the copy action; the page injects the Platform port. */
  onCopyText?: ((text: string) => void) | undefined
  /**
   * R151 ②: the Markdown body node replacing the raw text while
   * chat.markdownInput is on (the list injects its own renderer). Long-text
   * collapsing only applies to the raw-text path.
   */
  body?: ReactNode
}

const EDIT_BUTTON_CLASS =
  'cursor-pointer rounded-[6px] border border-[color:var(--border-strong)] bg-[color:var(--bg)] ' +
  'px-2.5 py-1 text-[length:var(--fs-13)] text-[color:var(--text)] transition-colors ' +
  'hover:bg-[color:var(--bg-subtle)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none ' +
  'disabled:cursor-default disabled:opacity-60'

export function UserMessage({
  text,
  notification = false,
  firstInList = false,
  attachments,
  editable = false,
  regenerable = false,
  onEditResend,
  onRegenerate,
  editPending = false,
  editAttachmentRefs,
  editUploader,
  timestampText,
  onCopyText,
  body,
}: UserMessageProps): ReactNode {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  // R166: the editor's attachment draft (prefill on open, abort on cancel).
  const platform = useOptionalPlatform()
  const editAttachments = useEditAttachments({ uploader: editUploader })
  const editRefs = editAttachmentRefs ?? []
  // R151 ②: 消息样式 与 默认展开长用户消息 live in the chatPrefs store.
  const messageStyle = useChatPrefsStore((state) => state.prefs.messageStyle)
  const expandLongByDefault = useChatPrefsStore((state) => state.prefs.expandLongUserMessages)
  const [userExpanded, setUserExpanded] = useState(false)
  const plain = messageStyle === 'plain'
  const long = body === undefined && text.length > USER_MESSAGE_COLLAPSE_CHARS
  // The default-expand preference wins over the per-message toggle; once the
  // user expands a collapsed message it stays expanded.
  const expanded = expandLongByDefault || userExpanded

  const openEditor = (): void => {
    setDraft(text)
    editAttachments.reset(editRefs)
    setEditing(true)
  }

  const cancelEdit = (): void => {
    // 取消 discards the editor INCLUDING its in-flight uploads (R166): the
    // aborts ride reset; the message's real attachments stay untouched.
    editAttachments.reset(editRefs)
    setEditing(false)
  }

  const confirm = (): void => {
    const trimmed = draft.trim()
    // R166: the composer's discipline — no submit while an upload is pending.
    if (trimmed === '' || editPending || editAttachments.hasPending) return
    onEditResend?.(trimmed, editAttachments.attachmentIds())
    setEditing(false)
  }

  const addEditAttachments = (): void => {
    void platform.pickFiles({ multiple: true }).then((files) => {
      if (files.length > 0) editAttachments.addFiles(files)
    })
  }

  // Card V-C (audit 1.14; Cherry MessageFrame.tsx:441): the bubble branch
  // also carries `empty:hidden`, `has-[.code-block]:w-full` and the
  // last-paragraph margin kill of the markdown-rendered body; the plain
  // style stays bare.
  const bubbleClass = plain
    ? 'max-w-full whitespace-pre-wrap break-words px-4 py-2.5 text-[length:var(--fs-14)] leading-relaxed text-[color:var(--text)]'
    : 'max-w-full whitespace-pre-wrap break-words rounded-[10px] bg-[color:var(--bg-muted)] px-4 py-2.5 text-[length:var(--fs-14)] leading-relaxed text-[color:var(--text)] ' +
      'empty:hidden has-[.code-block]:w-full [&_.markdown>p:last-child]:mb-0'
  const shownText = expanded || !long ? text : `${text.slice(0, USER_MESSAGE_COLLAPSE_CHARS)}…`

  return (
    <div
      data-part="user-message"
      data-editable={editable ? 'true' : 'false'}
      data-style={messageStyle}
      // R171: a notification-origin entry (the background-task wake) carries
      // the marker; typed user messages keep the attribute absent.
      {...(notification ? { 'data-notification': 'true' } : {})}
      className={
        'group/message flex w-full flex-col items-end' + (firstInList ? '' : ' pt-2.5 pb-0')
      }
    >
      <div className="flex w-full items-start justify-end gap-2.5">
        <div className="flex min-w-0 flex-1 flex-col items-end">
          {notification ? (
            <div
              data-part="user-message-origin"
              className="mb-1.5 text-[length:var(--fs-12)] leading-none text-[color:var(--text-3)]"
            >
              {t('app.chat.notification.label')}
            </div>
          ) : null}
          {attachments !== undefined && attachments !== null ? (
            <div data-part="user-attachments" className="mb-1.5">
              {attachments}
            </div>
          ) : null}
          {editing ? (
            <div
              data-part="user-message-edit"
              className="w-full rounded-[10px] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-3 py-2.5"
            >
              <textarea
                data-part="user-message-edit-input"
                rows={3}
                aria-label={t('app.chat.user.edit.aria')}
                value={draft}
                disabled={editPending}
                onChange={(event) => {
                  setDraft(event.target.value)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && !editPending) {
                    event.preventDefault()
                    cancelEdit()
                  }
                }}
                className="w-full resize-none border-0 bg-transparent text-[length:var(--fs-14)] leading-relaxed text-[color:var(--text)] focus:outline-none disabled:opacity-60"
              />
              {/* R166: the turn's current attachments as removable chips, then
                  the 添加附件 entry on the same composer-chip anatomy. */}
              <EditAttachmentChips
                chips={editAttachments.chips}
                onRemove={editAttachments.removeChip}
                onRetry={editAttachments.retryUpload}
              />
              <p
                data-part="user-message-edit-warning"
                className="mt-1 text-[length:var(--fs-12)] text-[color:var(--text-3)]"
              >
                {t('app.chat.user.edit.warning')}
              </p>
              <div className="mt-2 flex items-center justify-between gap-2">
                <button
                  type="button"
                  data-part="edit-add-attachment"
                  className={EDIT_BUTTON_CLASS}
                  disabled={editPending}
                  onClick={addEditAttachments}
                >
                  {t('app.chat.attach.pick')}
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-part="user-message-edit-cancel"
                    className={EDIT_BUTTON_CLASS}
                    disabled={editPending}
                    onClick={cancelEdit}
                  >
                    {t('app.chat.common.cancel')}
                  </button>
                  <button
                    type="button"
                    data-part="user-message-edit-confirm"
                    className={EDIT_BUTTON_CLASS}
                    disabled={editPending || draft.trim() === '' || editAttachments.hasPending}
                    onClick={confirm}
                  >
                    {t('app.chat.user.edit.confirm')}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div data-part="user-message-bubble" className={bubbleClass}>
              {body !== undefined ? body : shownText}
              {long ? (
                <button
                  type="button"
                  data-part="user-message-expand"
                  className="mt-1 block cursor-pointer border-0 bg-transparent p-0 text-[length:var(--fs-12)] text-[color:var(--text-3)] underline-offset-2 hover:text-[color:var(--text-2)] hover:underline focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
                  onClick={() => {
                    setUserExpanded((value) => !value)
                  }}
                >
                  {expanded ? t('app.chat.user.collapse') : t('app.chat.user.expand')}
                </button>
              ) : null}
            </div>
          )}
        </div>
        <div
          role="img"
          aria-label={t('app.chat.user.avatar')}
          className="mt-1.5 flex size-[30px] flex-none select-none items-center justify-center overflow-hidden rounded-full bg-[color:var(--success-soft)]"
        >
          <PersonIcon className="h-[18px] w-[18px] text-[color:var(--bg)]" />
        </div>
      </div>
      {!editing ? (
        <div
          data-part="user-message-footer"
          className="mt-1 mr-[30px] flex min-h-[26px] w-[calc(100%-30px)] max-w-full items-center justify-end text-xs leading-none"
        >
          {/* Cherry keeps the user footer hover-only (USER_MESSAGE_FOOTER_ACTIONS_CLASS). */}
          <div className="flex items-center gap-2 opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover/message:opacity-100">
            {timestampText !== undefined && timestampText !== '' ? (
              <span
                data-part="user-message-stamp"
                className="shrink-0 text-[length:var(--fs-12)] tabular-nums text-[color:var(--text-3)]"
              >
                {timestampText}
              </span>
            ) : null}
            <ActionBar
              role="user"
              text={text}
              editable={editable}
              onEdit={editable ? () => openEditor() : undefined}
              regenerable={regenerable}
              onRegenerate={regenerable ? onRegenerate : undefined}
              onCopyText={onCopyText}
            />
          </div>
        </div>
      ) : null}
    </div>
  )
}
