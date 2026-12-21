/*
 * The AI 协作 对话框 (ui-workflow R30 / R39〔2026-12-21 重写〕): a floating
 * composer centred at the bottom of the canvas — the way canvas tools such
 * as Lovart / Figma Make / Motiff keep their AI at hand. It has two states:
 *
 *   collapsed — the composer pill alone; while a turn streams the current
 *               assistant turn shows above it (receipts, tool rows, text), and
 *               an idle conversation shows its last assistant reply, which
 *               expands the card when clicked;
 *   expanded   — the conversation card above the composer: a slim header
 *               (title, workflow name, clear, collapse) over the log — user
 *               bubbles, assistant turns with their tool rows and one receipt
 *               per edit that landed on the canvas (a button centres the
 *               canvas on the touched node), the streamed text and the failure
 *               line — with three example prompts for an empty conversation.
 *
 * The composer itself is ONE element in both states, so the focus and the
 * draft survive a collapse or an expand. Enter sends, Shift+Enter is a
 * newline, an IME composition never sends, Escape collapses, and the send
 * button becomes stop while the turn streams. The box is inset from the
 * canvas's own chrome (the zoom controls on the left, the mini map or an
 * open right-hand panel on the right), so nothing covers anything.
 * Everything it shows comes in through props; `CopilotPanel` owns the state.
 */
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { AssistantBubble, PeekBubble } from './CopilotBubbles.js'
import type { AssistTurn } from './useAssistTurn.js'

export interface CopilotDockProps {
  readonly workflowId: string
  readonly workflowName: string
  readonly turns: readonly AssistTurn[]
  /** True while a turn streams (stop instead of send; clear disabled). */
  readonly busy: boolean
  /** True when the API is absent: sending is impossible. */
  readonly offline: boolean
  readonly draft: string
  readonly selectedCount: number
  /** The conversation card is open (R39); false = the composer alone. */
  readonly expanded: boolean
  /** The free width on the canvas's right (the mini map, or an open panel). */
  readonly rightReserve: number
  /** The model picker at the left of the composer (the panel's `CopilotModelPicker`). */
  readonly leading?: ReactNode | undefined
  onDraftChange(draft: string): void
  /** Sends `message` when given (an example prompt), else the draft. */
  onSubmit(message?: string): void
  onStop(): void
  onClear(): void
  onCollapse(): void
  onExpand(): void
  /** Centres the canvas on a node (the receipt's locate button). */
  focusNode(id: string): void
  /** Opens the model settings (the 「去选择模型」 action of a no-model failure). */
  onOpenModelSettings: (() => void) | undefined
}

/** Room left on the canvas for the bottom-left zoom controls and the dots toggle. */
export const COMPOSER_LEFT_RESERVE = 56
/** Room left for the mini map (CanvasStage keeps it at `bottom 12px, right 12px`; its box is 202px wide), plus a gap. */
export const COMPOSER_MINIMAP_RESERVE = 236
/** Room left for an open right-hand panel (FloatingPanel: 360px wide, 14px inset). */
export const COMPOSER_PANEL_RESERVE = 388

const ICON_BUTTON_CLASS =
  'grid h-7 w-7 shrink-0 cursor-pointer place-items-center rounded-[var(--r-sm)] border-0 bg-transparent ' +
  'text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] ' +
  'disabled:cursor-not-allowed disabled:opacity-40 focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const EXAMPLE_CLASS =
  'block w-full cursor-pointer rounded-[var(--r-md)] border border-[color:var(--border)] bg-transparent px-3 py-2 ' +
  'text-left text-[length:var(--fs-13)] text-[color:var(--text-2)] hover:border-[color:var(--border-strong)] ' +
  'hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const COMPOSER_CLASS =
  'max-h-[110px] min-w-0 flex-1 resize-none border-0 bg-transparent px-1 py-2 text-[length:var(--fs-13)] ' +
  'text-[color:var(--text)] placeholder:text-[color:var(--text-3)] focus-visible:outline-none'

const SEND_CLASS =
  'grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-full border-0 bg-[color:var(--accent)] ' +
  'text-[color:var(--text-on-accent)] hover:brightness-95 focus-visible:shadow-[var(--focus)] focus-visible:outline-none ' +
  'disabled:cursor-not-allowed disabled:opacity-40'

const STOP_CLASS =
  'grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-full border border-[color:var(--border-strong)] ' +
  'bg-transparent text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const COMPOSER_MAX_HEIGHT = 110

const EXAMPLE_KEYS = [
  'app.workflow.builder.chat.example.read',
  'app.workflow.builder.chat.example.branch',
  'app.workflow.builder.chat.example.fix',
] as const

function SparkIcon(): ReactNode {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4">
      <path
        d="M8 1.8c.3 2.9 1.6 4.2 4.5 4.5-2.9.3-4.2 1.6-4.5 4.5-.3-2.9-1.6-4.2-4.5-4.5 2.9-.3 4.2-1.6 4.5-4.5ZM12.8 10.2c.2 1.3.7 1.8 2 2-1.3.2-1.8.7-2 2-.2-1.3-.7-1.8-2-2 1.3-.2 1.8-.7 2-2Z"
        fill="currentColor"
      />
    </svg>
  )
}

function ClearIcon(): ReactNode {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4">
      <path
        d="M3 4.5h10M6.5 4.5V3.4c0-.5.4-.9.9-.9h1.2c.5 0 .9.4.9.9v1.1M4.5 4.5l.6 8c0 .6.5 1 1 1h3.8c.5 0 1-.4 1-1l.6-8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
    </svg>
  )
}

function CollapseIcon(): ReactNode {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4">
      <path d="m4 6.5 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function SendIcon(): ReactNode {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4">
      <path d="M8 13V3M4 7l4-4 4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function StopIcon(): ReactNode {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="h-3.5 w-3.5">
      <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" fill="currentColor" />
    </svg>
  )
}

export function CopilotDock({
  workflowId,
  workflowName,
  turns,
  busy,
  offline,
  draft,
  selectedCount,
  expanded,
  rightReserve,
  leading,
  onDraftChange,
  onSubmit,
  onStop,
  onClear,
  onCollapse,
  onExpand,
  focusNode,
  onOpenModelSettings,
}: CopilotDockProps): ReactNode {
  const { t } = useTranslation()
  const logRef = useRef<HTMLDivElement | null>(null)
  const areaRef = useRef<HTMLTextAreaElement | null>(null)
  const composingRef = useRef(false)

  // The conversation follows the newest turn.
  useEffect(() => {
    const log = logRef.current
    if (log === null) return
    log.scrollTop = log.scrollHeight
  }, [turns, expanded])

  // The composer auto-grows to its cap.
  useEffect(() => {
    const area = areaRef.current
    if (area === null) return
    area.style.height = 'auto'
    area.style.height = `${String(Math.min(Math.max(area.scrollHeight, 36), COMPOSER_MAX_HEIGHT))}px`
  }, [draft])

  const onComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Escape' && expanded) {
      event.preventDefault()
      onCollapse()
      return
    }
    if (event.key !== 'Enter') return
    // An IME composition's Enter confirms the candidate text and never sends.
    if (composingRef.current || event.nativeEvent.isComposing === true) {
      event.preventDefault()
      return
    }
    if (event.shiftKey) return // the newline stays in the draft
    event.preventDefault()
    onSubmit()
  }

  const empty = turns.length === 0
  const last = turns.length === 0 ? null : (turns[turns.length - 1] as AssistTurn)
  // Collapsed, the box shows the turn in progress, or the last reply once idle.
  const peek = last !== null && last.role === 'assistant' ? last : null

  return (
    <div
      data-part="chat-dock"
      data-workflow-id={workflowId}
      data-expanded={expanded ? 'true' : 'false'}
      className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-end"
      style={{ paddingLeft: COMPOSER_LEFT_RESERVE, paddingRight: rightReserve, paddingTop: 72, paddingBottom: 16 }}
    >
      {/* The grid rows let the log shrink and scroll under the card's height cap. */}
      <div className="pointer-events-auto grid min-h-0 w-full min-w-0 max-w-[640px] grid-rows-[minmax(0,1fr)]">
        <div
          data-part="chat-card"
          className={
            expanded
              ? 'grid min-h-0 grid-rows-[minmax(0,1fr)] overflow-hidden rounded-[18px] border border-[color:var(--border)] bg-[color:var(--bg)] shadow-[var(--shadow-md)]'
              : 'contents'
          }
        >
          {!expanded && peek !== null ? (
            busy ? (
              // Collapsed while the turn runs: the newest thing the AI did stays in view.
              <div data-part="chat-peek" data-state="live" className="mb-2 w-full max-w-[92%] justify-self-center">
                <PeekBubble entry={peek} streaming focusNode={focusNode} onOpenModelSettings={onOpenModelSettings} />
              </div>
            ) : (
              // Idle: the last reply, one click away from the whole conversation.
              <div
                role="button"
                tabIndex={0}
                data-part="chat-peek"
                data-state="idle"
                aria-label={t('app.workflow.builder.chat.expand')}
                className="mb-2 w-full max-w-[92%] cursor-pointer justify-self-center rounded-[12px] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
                onClick={onExpand}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    onExpand()
                  }
                }}
              >
                <PeekBubble entry={peek} streaming={false} focusNode={focusNode} onOpenModelSettings={onOpenModelSettings} />
              </div>
            )
          ) : null}
          {expanded ? (
            <div className="flex shrink-0 items-center gap-2 border-b border-[color:var(--border)] px-4 pb-2 pt-3">
              <span className="text-[color:var(--accent)]" aria-hidden>
                <SparkIcon />
              </span>
              <h2 className="shrink-0 text-[length:var(--fs-13)] font-semibold text-[color:var(--text)]">{t('app.workflow.builder.chat.title')}</h2>
              <p className="min-w-0 flex-1 truncate text-[length:var(--fs-12)] text-[color:var(--text-3)]">{workflowName}</p>
              <button
                type="button"
                data-part="chat-clear"
                aria-label={t('app.workflow.builder.chat.clear')}
                title={t('app.workflow.builder.chat.clear')}
                disabled={busy || empty}
                onClick={onClear}
                className={ICON_BUTTON_CLASS}
              >
                <ClearIcon />
              </button>
              <button
                type="button"
                data-part="chat-collapse"
                aria-label={t('app.workflow.builder.chat.collapse')}
                title={t('app.workflow.builder.chat.collapse')}
                onClick={onCollapse}
                className={ICON_BUTTON_CLASS}
              >
                <CollapseIcon />
              </button>
            </div>
          ) : null}
          {expanded ? (
            <div ref={logRef} data-part="chat-log" className="grid min-h-0 grid-rows-[minmax(0,1fr)] overflow-y-auto">
              <div className="flex flex-col gap-2 px-4 py-3">
                {empty ? (
                  <>
                    <p data-part="chat-hint" className="mb-1 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
                      {t('app.workflow.builder.chat.hint')}
                    </p>
                    <div data-part="chat-examples" className="flex flex-col gap-1.5 pb-1">
                      {EXAMPLE_KEYS.map((key) => (
                        <button
                          key={key}
                          type="button"
                          data-part="chat-example"
                          disabled={busy || offline}
                          onClick={() => {
                            onSubmit(t(key))
                          }}
                          className={EXAMPLE_CLASS}
                        >
                          {t(key)}
                        </button>
                      ))}
                    </div>
                  </>
                ) : null}
                {turns.map((entry, index) =>
                  entry.role === 'user' ? (
                    <div
                      key={index}
                      data-part="chat-bubble"
                      data-role="user"
                      className="max-w-[88%] self-end rounded-[12px] bg-[color:var(--accent-soft)] px-3 py-1.5 text-[length:var(--fs-13)] text-[color:var(--text)]"
                    >
                      <p className="whitespace-pre-wrap break-words">{entry.text}</p>
                    </div>
                  ) : (
                    <AssistantBubble
                      key={index}
                      entry={entry}
                      streaming={busy && index === turns.length - 1}
                      focusNode={focusNode}
                      onOpenModelSettings={onOpenModelSettings}
                    />
                  ),
                )}
              </div>
            </div>
          ) : null}
          {/* One element in both states: the focus and the draft survive a collapse. */}
          <div
            data-part="chat-composer"
            className={
              'flex shrink-0 flex-col bg-[color:var(--bg)] px-3 py-2 ' +
              (expanded
                ? 'border-t border-[color:var(--border)]'
                : 'rounded-[24px] border border-[color:var(--border-strong)] shadow-[var(--shadow-md)]')
            }
          >
            {selectedCount > 0 ? (
              <p data-part="chat-selection" className="px-1 pb-0.5 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
                {t('app.workflow.builder.chat.selection', { count: selectedCount })}
              </p>
            ) : null}
            <div className="flex items-end gap-2">
              {leading === undefined ? null : (
                // Aligned to the input's first line, whatever height the draft grows to.
                <div className="flex h-9 shrink-0 items-center">{leading}</div>
              )}
              <textarea
                ref={areaRef}
                data-part="chat-composer-input"
                aria-label={t('app.workflow.builder.chat.composer.aria')}
                rows={1}
                value={draft}
                placeholder={t('app.workflow.builder.chat.composer.placeholder')}
                onChange={(event) => {
                  onDraftChange(event.target.value)
                }}
                // Focus OR a click expands: after Escape the box keeps its focus,
                // so clicking back into it must still open the card.
                onFocus={onExpand}
                onClick={onExpand}
                onKeyDown={onComposerKeyDown}
                onCompositionStart={() => {
                  composingRef.current = true
                }}
                onCompositionEnd={() => {
                  composingRef.current = false
                }}
                className={COMPOSER_CLASS}
              />
              {busy ? (
                <button
                  type="button"
                  data-part="chat-send"
                  data-state="stop"
                  aria-label={t('app.workflow.builder.chat.stop')}
                  title={t('app.workflow.builder.chat.stop')}
                  onClick={onStop}
                  className={STOP_CLASS}
                >
                  <StopIcon />
                </button>
              ) : (
                <button
                  type="button"
                  data-part="chat-send"
                  data-state="send"
                  disabled={draft.trim() === '' || offline}
                  aria-label={t('app.workflow.builder.chat.send')}
                  title={t('app.workflow.builder.chat.send')}
                  onClick={() => {
                    onSubmit()
                  }}
                  className={SEND_CLASS}
                >
                  <SendIcon />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
