/*
 * Message footer (card U9; specs/web R95/R96〔2026-12-13 修订 · 灰色设置〕):
 * Cherry Studio's MessageFooter — a hover action bar on the left (copy ·
 * read-aloud · regenerate · translate) and the meta readout on the right.
 * Structure ported from components/chat/messages/frame/MessageFrame.tsx
 * (AGPL-3.0, read-only reference; not copied). Every button acts: copy
 * writes the clipboard, read-aloud speaks through the system voice,
 * regenerate rewinds and re-answers the last turn, translate runs the
 * message through the 翻译模型 chain and shows the result under the bar.
 * Cherry's @模型 / 笔记 / 删除 / 更多 have no feature behind them in this
 * product and are not rendered.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { CheckIcon, CopyIcon, EditPenIcon, LanguagesIcon, RefreshIcon, VolumeIcon } from './icons.js'
import { useElapsedSeconds } from './useElapsedSeconds.js'

const COPIED_RESET_MS = 2000

/** One 26px icon button of the bar; `disabled` renders Cherry's muted state. */
function ActionButton({
  label,
  disabled = false,
  pressed = false,
  onClick,
  children,
}: {
  label: string
  disabled?: boolean
  pressed?: boolean
  onClick?: () => void
  children: ReactNode
}): ReactNode {
  return (
    <button
      type="button"
      data-part="message-action"
      data-action={label}
      aria-label={label}
      title={label}
      aria-pressed={pressed || undefined}
      aria-disabled={disabled || undefined}
      disabled={disabled}
      onClick={disabled ? undefined : onClick}
      className={
        'grid size-[26px] cursor-pointer place-items-center rounded-[6px] border-0 bg-transparent p-1 ' +
        'text-[color:var(--text-3)] transition-all duration-150 ease-out hover:text-[color:var(--text)] ' +
        'hover:bg-[color:var(--bg-muted)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none ' +
        'disabled:cursor-not-allowed disabled:opacity-40'
      }
    >
      {children}
    </button>
  )
}

const ICON_CLASS = 'h-[15px] w-[15px]'

/** Writes to the clipboard; the injected seam wins, the browser API is the fallback. */
async function writeClipboard(text: string, copyText: ((text: string) => void) | undefined): Promise<void> {
  if (copyText !== undefined) {
    copyText(text)
    return
  }
  const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined
  if (clipboard !== undefined) {
    await clipboard.writeText(text).catch(() => {})
  }
}

export interface ActionBarProps {
  /** Which message role the bar belongs to; decides the button set. */
  role: 'user' | 'assistant'
  /** The message text the copy action writes. */
  text: string
  /**
   * User messages only: offers the wired F2.13 edit entry (the last message
   * of an idle session). Without it the edit button renders disabled.
   */
  editable?: boolean | undefined
  /** Confirms the edit; MessageList hands over the turn-scoped callback. */
  onEdit?: (() => void) | undefined
  /**
   * specs/http R43: offers the wired regenerate entry (the last turn of an
   * idle session; on the assistant row for its frame of that turn).
   */
  regenerable?: boolean | undefined
  /** Confirms the regenerate; MessageList hands over the turn-scoped callback. */
  onRegenerate?: (() => void) | undefined
  /** Clipboard seam; the page injects the Platform port. */
  onCopyText?: ((text: string) => void) | undefined
  /**
   * Assistant only: translates the text and answers the translation; absent
   * outside an ApiProvider (the button then is not rendered).
   */
  onTranslate?: ((text: string) => Promise<string>) | null | undefined
}

/** Speaks `text` once in the interface language; resolves when the utterance ends. */
export function readAloud(text: string, language: string): { done: Promise<void>; stop(): void } {
  const synthesis = window.speechSynthesis
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.lang = language
  let finish = (): void => {}
  const done = new Promise<void>((resolve) => {
    finish = resolve
  })
  utterance.onend = finish
  utterance.onerror = finish
  synthesis.speak(utterance)
  return {
    done,
    stop: () => {
      finish()
      synthesis.cancel()
    },
  }
}

const TRANSLATE_ERROR_RESET_MS = 4000

/** The hover action bar (specs/web R96): every button acts. */
export function ActionBar({
  role,
  text,
  editable = false,
  onEdit,
  regenerable = false,
  onRegenerate,
  onCopyText,
  onTranslate,
}: ActionBarProps): ReactNode {
  const { t, i18n } = useTranslation()
  const [speaking, setSpeaking] = useState(false)
  const [translation, setTranslation] = useState<string | null>(null)
  const [translationFailed, setTranslationFailed] = useState(false)
  const speechRef = useRef<{ done: Promise<void>; stop(): void } | null>(null)
  const resetRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    return () => {
      speechRef.current?.stop()
      if (resetRef.current !== null) clearTimeout(resetRef.current)
    }
  }, [])
  // A new translation request replaces the previous result.
  useEffect(() => {
    setTranslation(null)
  }, [text])
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current)
    }
  }, [])

  const copy = (): void => {
    void writeClipboard(text, onCopyText)
    setCopied(true)
    if (timerRef.current !== null) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      setCopied(false)
    }, COPIED_RESET_MS)
  }

  const copyButton = (
    <ActionButton label={t('app.chat.actions.copy')} onClick={copy}>
      {copied ? (
        <CheckIcon className={ICON_CLASS + ' text-[color:var(--accent)]'} />
      ) : (
        <CopyIcon className={ICON_CLASS} />
      )}
    </ActionButton>
  )
  const regenerate =
    regenerable && onRegenerate !== undefined ? (
      <ActionButton label={t('app.chat.actions.regenerate')} onClick={onRegenerate}>
        <RefreshIcon className={ICON_CLASS} />
      </ActionButton>
    ) : null
  const readAloudButton =
    typeof window !== 'undefined' && window.speechSynthesis !== undefined ? (
      <ActionButton
        label={t('app.chat.actions.readAloud')}
        pressed={speaking}
        onClick={() => {
          if (speechRef.current !== null) {
            speechRef.current.stop()
            speechRef.current = null
            setSpeaking(false)
            return
          }
          if (text.trim() === '') return
          const speech = readAloud(text, i18n.language)
          speechRef.current = speech
          setSpeaking(true)
          void speech.done.then(() => {
            if (speechRef.current === speech) {
              speechRef.current = null
              setSpeaking(false)
            }
          })
        }}
      >
        <VolumeIcon className={ICON_CLASS + (speaking ? ' text-[color:var(--accent)]' : '')} />
      </ActionButton>
    ) : null
  const translateButton =
    role === 'assistant' && onTranslate != null && text.trim() !== '' ? (
      <ActionButton
        label={t('app.chat.actions.translate')}
        pressed={translation !== null}
        onClick={() => {
          if (resetRef.current !== null) clearTimeout(resetRef.current)
          setTranslationFailed(false)
          onTranslate(text)
            .then((result) => setTranslation(result.trim() === '' ? null : result))
            .catch(() => {
              setTranslationFailed(true)
              resetRef.current = setTimeout(() => setTranslationFailed(false), TRANSLATE_ERROR_RESET_MS)
            })
        }}
      >
        <LanguagesIcon className={ICON_CLASS + (translation !== null ? ' text-[color:var(--accent)]' : '')} />
      </ActionButton>
    ) : null
  const bar = (
    <div
      data-part="message-actions"
      data-role={role}
      data-copied={copied ? 'true' : 'false'}
      className="flex select-none flex-row items-center gap-1.5"
    >
      {copyButton}
      {role === 'assistant' ? (
        <>
          {readAloudButton}
          {regenerate}
          {translateButton}
        </>
      ) : (
        <>
          {editable && onEdit !== undefined ? (
            <ActionButton label={t('app.chat.user.edit.aria')} onClick={onEdit}>
              <EditPenIcon className={ICON_CLASS} />
            </ActionButton>
          ) : null}
          {regenerate}
        </>
      )}
    </div>
  )
  if (role !== 'assistant') return bar
  return (
    <div data-part="message-footer" className="flex min-w-0 flex-col">
      {bar}
      {translation !== null ? (
        <p data-part="message-translation" className="mt-1 whitespace-pre-wrap text-[color:var(--text-2)]">
          {translation}
        </p>
      ) : null}
      {translationFailed ? (
        <p data-part="message-translation-error" role="status" className="mt-1 text-[color:var(--text-3)]">
          {t('app.chat.actions.translateFailed')}
        </p>
      ) : null}
    </div>
  )
}

export interface AssistantMetaProps {
  /** streaming while deltas may still arrive; completed / stopped when done. */
  outcome: 'streaming' | 'completed' | 'stopped'
  /** Which part of the turn is currently open ('text' | 'reasoning' | null). */
  activePart: 'text' | 'reasoning' | null
  /** Settled total duration of the frame's turn in milliseconds, when known. */
  durationMs?: number | undefined
  /** The turn is parked on an unresolved approval (R39 phrase). */
  awaitingApproval?: boolean | undefined
  /** The turn is live and holds an unanswered question (R39 phrase). */
  awaitingAnswer?: boolean | undefined
  /** Formatted `MM/DD HH:mm` stamp of the frame's last settled part. */
  timestampText?: string | undefined
  /** Formatted token count of the turn ("1.2k Tokens"); omitted when unknown. */
  tokensText?: string | undefined
}

/** The meta readout on the footer's right (specs/web R95). */
export function AssistantMeta({
  outcome,
  activePart,
  durationMs,
  awaitingApproval = false,
  awaitingAnswer = false,
  timestampText,
  tokensText,
}: AssistantMetaProps): ReactNode {
  const { t } = useTranslation()
  const streaming = outcome === 'streaming'
  // Wall-clock fallback (card F2.3 semantics, kept by R95): parts without
  // settled durations are measured on the client while streaming; the clock
  // freezes the moment the turn settles, and pauses while the turn is parked
  // on an approval or a question (waiting for the user is not the model
  // running). A settled duration from the view always wins.
  const paused = awaitingApproval || awaitingAnswer
  const { totalSeconds } = useElapsedSeconds(streaming && !paused)

  // R39's state phrases keep their exact wording while the turn is live or
  // parked; settled turns switch to the Cherry meta line.
  let live: string | null = null
  if (awaitingApproval) live = t('app.chat.status.awaitingApproval')
  else if (awaitingAnswer) live = t('app.chat.status.awaitingAnswer')
  else if (streaming)
    live = activePart === 'reasoning' ? t('app.chat.status.thinking') : t('app.chat.status.generating')

  const seconds = durationMs !== undefined ? Math.max(0, Math.round(durationMs / 1000)) : totalSeconds
  const durationText = seconds === null ? null : t('app.chat.meta.duration', { seconds })

  return (
    <span
      data-part="assistant-meta"
      data-state={streaming ? 'streaming' : outcome}
      className="whitespace-nowrap text-[length:var(--fs-12)] leading-none tabular-nums text-[color:var(--text-3)]"
    >
      {live !== null ? (
        <span data-part="assistant-status-text">{live}</span>
      ) : (
        <>
          {timestampText !== undefined && timestampText !== '' ? (
            <span data-part="assistant-meta-timestamp">{timestampText}</span>
          ) : null}
          {tokensText !== undefined && tokensText !== '' ? (
            <>
              <span aria-hidden="true" className="px-1">
                ·
              </span>
              <span data-part="assistant-meta-tokens">{tokensText}</span>
            </>
          ) : null}
          {durationText !== null ? (
            <>
              <span aria-hidden="true" className="px-1">
                ·
              </span>
              <span data-part="assistant-meta-duration">{durationText}</span>
            </>
          ) : null}
        </>
      )}
    </span>
  )
}
