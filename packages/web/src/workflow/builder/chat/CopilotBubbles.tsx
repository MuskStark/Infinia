/*
 * The AI 协作 conversation's bubbles (ui-workflow R30): a tool-activity row
 * and an assistant turn — tool rows, one receipt per edit that landed on the
 * canvas (a button centres the canvas on the touched node), the streamed text
 * and the failure line, with the actionable line for a missing default model.
 * and the failure line, with the actionable line for a missing default model;
 * and the collapsed 对话框's one-line peek of a turn (R39).
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { EditReceipt } from './EditReceipt.js'
import type { AssistToolRow, AssistTurn } from './useAssistTurn.js'

/** The stream error that means the user has no default model to draw with. */
const NO_MODEL_CODE = 'UNPROCESSABLE_NO_MODEL'

const ACTION_LINK_CLASS =
  'mt-1 cursor-pointer rounded-[var(--r-sm)] border-0 bg-transparent px-1.5 py-0.5 text-[length:var(--fs-12)] ' +
  'font-medium text-[color:var(--accent)] hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] ' +
  'focus-visible:outline-none'

const SPINNER_CLASS = 'h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent'

/** The first 140 characters of a tool result (the activity row's detail). */
const DETAIL_LIMIT = 140

/** One tool-activity row: "Calling …" while calling, then check / cross + the result's head. */
function ToolRow({ row }: { row: AssistToolRow }): ReactNode {
  const { t } = useTranslation()
  const detail = row.detail !== undefined ? row.detail.slice(0, DETAIL_LIMIT) : ''
  return (
    <div data-part="chat-tool-row" data-state={row.state} className="flex items-start gap-1.5 text-[length:var(--fs-12)] text-[color:var(--text-2)]">
      {row.state === 'calling' ? (
        <>
          <span className={SPINNER_CLASS} aria-hidden />
          <span>{t('app.workflow.builder.chat.tool.calling', { name: row.name })}</span>
        </>
      ) : (
        <>
          {row.state === 'done' ? (
            <svg aria-hidden viewBox="0 0 16 16" className="mt-0.5 h-3.5 w-3.5 flex-none text-[color:var(--success)]">
              <path d="m3.5 8.5 3 3 6-6.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : (
            <svg aria-hidden viewBox="0 0 16 16" className="mt-0.5 h-3.5 w-3.5 flex-none text-[color:var(--danger)]">
              <path d="m4.5 4.5 7 7m0-7-7 7" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          )}
          <span className="min-w-0 break-all">
            {row.name}
            {detail !== '' ? <span className="text-[color:var(--text-3)]"> — {detail}</span> : null}
          </span>
        </>
      )}
    </div>
  )
}

/** One assistant turn: tool rows, the receipts, the streamed text (spinner before it), the failure line. */
export function AssistantBubble({
  entry,
  streaming,
  focusNode,
  onOpenModelSettings,
}: {
  entry: AssistTurn
  streaming: boolean
  focusNode(id: string): void
  onOpenModelSettings: (() => void) | undefined
}): ReactNode {
  const { t } = useTranslation()
  const edits = entry.edits ?? []
  const idle = !streaming && entry.text === '' && edits.length === 0 && entry.error == null
  const thinking = streaming && entry.text === ''
  return (
    <div data-part="chat-bubble" data-role="assistant" className="max-w-[92%] self-start rounded-[12px] bg-[color:var(--bg-hover)] px-3 py-2">
      {entry.tools !== undefined && entry.tools.length > 0 ? (
        <div className="mb-1.5 flex flex-col gap-1">
          {entry.tools.map((row) => (
            <ToolRow key={row.id} row={row} />
          ))}
        </div>
      ) : null}
      {edits.length > 0 ? (
        <div data-part="chat-edits" className="mb-1 flex flex-col gap-0.5">
          {edits.map((edit, at) => (
            <EditReceipt key={at} edit={edit} onLocate={focusNode} />
          ))}
        </div>
      ) : null}
      {thinking ? (
        <p data-part="chat-thinking" className="flex items-center gap-1.5 text-[length:var(--fs-13)] text-[color:var(--text-2)]">
          <span className={SPINNER_CLASS} aria-hidden />
          {t('app.workflow.builder.chat.thinking')}
        </p>
      ) : entry.text !== '' ? (
        <p className="whitespace-pre-wrap break-words text-[length:var(--fs-13)] text-[color:var(--text)]">{entry.text}</p>
      ) : null}
      {idle ? (
        // The turn ended with neither text nor an edit (a stop, or an empty answer).
        <p data-part="chat-idle" className="text-[length:var(--fs-12)] text-[color:var(--text-3)]">
          {t('app.workflow.builder.chat.failed')}
        </p>
      ) : null}
      {entry.errorCode === NO_MODEL_CODE ? (
        // Actionable: the user has no default model; say so and offer the way.
        <div data-part="chat-no-model" className="mt-1 text-[length:var(--fs-12)]">
          <p className="text-[color:var(--danger)]">{t('app.workflow.builder.chat.noModel')}</p>
          {onOpenModelSettings === undefined ? null : (
            <button type="button" data-part="chat-no-model-action" onClick={onOpenModelSettings} className={ACTION_LINK_CLASS}>
              {t('app.workflow.builder.chat.noModel.action')}
            </button>
          )}
        </div>
      ) : entry.error !== null && entry.error !== undefined ? (
        <div data-part="chat-error" className="mt-1 text-[length:var(--fs-12)]">
          <p className="text-[color:var(--danger)]">{t('app.workflow.builder.chat.failed')}</p>
          {/* The server's developer message, for diagnosis. */}
            {entry.error === '' ? null : <p className="mt-0.5 break-words text-[color:var(--text-3)]">{entry.error}</p>}
        </div>
      ) : null}
    </div>
  )
}

/** The last element of a list, or null. */
function lastOf<T>(items: readonly T[]): T | null {
  return items.length === 0 ? null : (items[items.length - 1] as T)
}

/**
 * The collapsed 对话框's peek (R39): ONE compact line of the assistant turn
 * above the composer, instead of the whole turn — the newest thing that
 * happened (the tool call in progress, else the last edit's receipt, else the
 * streamed text, clamped to two lines), plus a failure line when the turn
 * failed. A turn that has produced nothing yet shows the thinking row.
 */
export function PeekBubble({
  entry,
  streaming,
  focusNode,
  onOpenModelSettings,
}: {
  entry: AssistTurn
  streaming: boolean
  focusNode(id: string): void
  onOpenModelSettings: (() => void) | undefined
}): ReactNode {
  const { t } = useTranslation()
  const edits = entry.edits ?? []
  const tools = entry.tools ?? []
  const calling = tools.find((row) => row.state === 'calling')
  const failed =
    entry.errorCode === NO_MODEL_CODE
      ? t('app.workflow.builder.chat.noModel')
      : entry.error !== null && entry.error !== undefined
        ? t('app.workflow.builder.chat.failed')
        : null
  // Order of interest: a call in flight, the last edit, the text.
  const showTool = calling ?? (edits.length === 0 && entry.text === '' ? lastOf(tools) : null)
  const showEdit = calling === undefined ? lastOf(edits) : null
  const showText = entry.text !== '' && calling === undefined
  const idle = !streaming && entry.text === '' && edits.length === 0 && failed === null
  return (
    <div
      data-part="chat-peek-bubble"
      data-streaming={streaming ? 'true' : 'false'}
      className="rounded-[12px] bg-[color:var(--bg)] px-3 py-2 text-left shadow-[var(--shadow-sm)]"
    >
      {showTool !== null ? (
        <div className={showEdit !== null || showText ? 'mb-1' : undefined}>
          <ToolRow row={showTool} />
        </div>
      ) : null}
      {showEdit !== null ? (
        <div className={showText ? 'mb-1' : undefined}>
          <EditReceipt edit={showEdit} onLocate={focusNode} />
        </div>
      ) : null}
      {streaming && showTool === null && showEdit === null && entry.text === '' ? (
        <p data-part="chat-thinking" className="flex items-center gap-1.5 text-[length:var(--fs-13)] text-[color:var(--text-2)]">
          <span className={SPINNER_CLASS} aria-hidden />
          {t('app.workflow.builder.chat.thinking')}
        </p>
      ) : null}
      {showText ? (
        <p className="line-clamp-2 whitespace-pre-wrap break-words text-[length:var(--fs-13)] text-[color:var(--text)]">{entry.text}</p>
      ) : null}
      {idle ? (
        <p data-part="chat-idle" className="text-[length:var(--fs-12)] text-[color:var(--text-3)]">
          {t('app.workflow.builder.chat.failed')}
        </p>
      ) : null}
      {failed === null ? null : (
        <div data-part={entry.errorCode === NO_MODEL_CODE ? 'chat-no-model' : 'chat-error'} className="mt-1 text-[length:var(--fs-12)]">
          <p className="text-[color:var(--danger)]">{failed}</p>
          {/* The server's developer message, for diagnosis. */}
          {entry.errorCode !== NO_MODEL_CODE && entry.error !== null && entry.error !== undefined && entry.error !== '' ? (
            <p className="mt-0.5 line-clamp-2 break-words text-[color:var(--text-3)]">{entry.error}</p>
          ) : null}
          {entry.errorCode === NO_MODEL_CODE && onOpenModelSettings !== undefined ? (
            <button type="button" data-part="chat-no-model-action" onClick={onOpenModelSettings} className={ACTION_LINK_CLASS}>
              {t('app.workflow.builder.chat.noModel.action')}
            </button>
          ) : null}
        </div>
      )}
    </div>
  )
}

