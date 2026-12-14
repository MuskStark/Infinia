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
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { USER_MESSAGE_COLLAPSE_CHARS, useChatPrefsStore } from '../../state/chatPrefs.js'
import { PersonIcon } from './icons.js'
import { ActionBar } from './MessageFooter.js'

export interface UserMessageProps {
  /** The message text the user sent. */
  text: string
  /**
   * Slot above the bubble for attachment and reference chips (card F2.11).
   * Left empty until that card lands.
   */
  attachments?: ReactNode
  /** Offers the wired edit action in the hover bar (last message, idle). */
  editable?: boolean | undefined
  /** specs/http R43: the wired regenerate entry (last message, idle session). */
  regenerable?: boolean | undefined
  /** Confirms the edit; the caller owns the request and its failure handling. */
  onEditResend?: ((text: string) => void) | undefined
  /** specs/http R43: confirms the regenerate (rewind + re-answer the same input). */
  onRegenerate?: (() => void) | undefined
  /** While the edit request is in flight both editor buttons disable. */
  editPending?: boolean | undefined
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
  firstInList = false,
  attachments,
  editable = false,
  regenerable = false,
  onEditResend,
  onRegenerate,
  editPending = false,
  timestampText,
  onCopyText,
  body,
}: UserMessageProps): ReactNode {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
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
    setEditing(true)
  }

  const confirm = (): void => {
    const trimmed = draft.trim()
    if (trimmed === '' || editPending) return
    onEditResend?.(trimmed)
    setEditing(false)
  }

  const bubbleClass = plain
    ? 'max-w-full whitespace-pre-wrap break-words px-4 py-2.5 text-[length:var(--fs-14)] leading-relaxed text-[color:var(--text)]'
    : 'max-w-full whitespace-pre-wrap break-words rounded-[10px] bg-[color:var(--bg-muted)] px-4 py-2.5 text-[length:var(--fs-14)] leading-relaxed text-[color:var(--text)]'
  const shownText = expanded || !long ? text : `${text.slice(0, USER_MESSAGE_COLLAPSE_CHARS)}…`

  return (
    <div
      data-part="user-message"
      data-editable={editable ? 'true' : 'false'}
      data-style={messageStyle}
      className={
        'group/message flex w-full flex-col items-end' + (firstInList ? '' : ' pt-2.5 pb-0')
      }
    >
      <div className="flex w-full items-start justify-end gap-2.5">
        <div className="flex min-w-0 flex-1 flex-col items-end">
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
                    setEditing(false)
                  }
                }}
                className="w-full resize-none border-0 bg-transparent text-[length:var(--fs-14)] leading-relaxed text-[color:var(--text)] focus:outline-none disabled:opacity-60"
              />
              <p
                data-part="user-message-edit-warning"
                className="mt-1 text-[length:var(--fs-12)] text-[color:var(--text-3)]"
              >
                {t('app.chat.user.edit.warning')}
              </p>
              <div className="mt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  data-part="user-message-edit-cancel"
                  className={EDIT_BUTTON_CLASS}
                  disabled={editPending}
                  onClick={() => {
                    setEditing(false)
                  }}
                >
                  {t('app.chat.common.cancel')}
                </button>
                <button
                  type="button"
                  data-part="user-message-edit-confirm"
                  className={EDIT_BUTTON_CLASS}
                  disabled={editPending || draft.trim() === ''}
                  onClick={confirm}
                >
                  {t('app.chat.user.edit.confirm')}
                </button>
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
