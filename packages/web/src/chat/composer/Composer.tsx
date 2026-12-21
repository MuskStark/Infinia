/*
 * Composer (card F2.10; anatomy revised by U9 / specs/web R99, R155 by card
 * V-A; visual source Cherry Studio's ComposerSurface.tsx + SendMessageButton —
 * AGPL-3.0 read-only reference, structure only): a 20px rounded card, the
 * auto-growing textarea (two-line minimum, capped at `maxLines` or the R155
 * custom height), Enter sends / Shift+Enter newline / Esc stops (while
 * running), Cherry's h-10 toolbar (paperclip + image entries, the「＋」menu
 * of F2.11, the R149 web-search globe, dictation mic disabled). No model →
 * grayed field + settings hint; since U-F a pending approval/question never
 * reaches this component (the shell swaps in PendingRequestSlot). R155: the
 * intake (drop/paste files → `onIntakeFiles`), the resize handle + expand
 * corner (ComposerResizeHandle.tsx), and the aria-disabled send control that
 * reports the click reason via `onSendRejected`, its title carrying the
 * active shortcut. IME-safe: Enter while composing never submits. The shell
 * owns the draft (F2.13 can overwrite it); nothing here calls HTTP.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SessionStatus } from '@infinia/v2-client'

import { ArrowUpIcon, CirclePauseIcon, GlobeIcon, ImageIcon, MicIcon, PaperclipIcon, PlusIcon } from '../messages/icons.js'
import { McpAppMenuGroup, type McpAppMenuEntry } from '../mcp-apps/menu.js'
import { ComposerResizeHandle, useComposerEditorSizing } from './ComposerResizeHandle.js'
import { useComposerIntake } from './useComposerIntake.js'
import { isApplePlatform } from '../../shortcuts/useGlobalShortcuts.js'

export type ComposerDisabledReason = 'no-model' | 'awaiting-approval'

/** The toolbar slots the shell wires; omitted entries render disabled. */
export interface ComposerToolbar {
  /** Opens the attachment picker (paperclip entry). */
  onPickFiles?: (() => void) | undefined
  /** Opens the image picker (picture entry; same port, media-agnostic). */
  onPickImages?: (() => void) | undefined
  /** Inserts a `@` / `/` trigger token so the F2.11 panel opens. */
  onTrigger?: ((kind: 'mention' | 'skill') => void) | undefined
  /** 〔2026-12-10 · S-07 R35〕MCP App launcher entries for the「工具」group;
   * selecting one opens the App without the model. */
  apps?: readonly McpAppMenuEntry[] | undefined
  onOpenApp?: ((entry: { serverId: string; resourceUri: string }) => void) | undefined
  /**
   * 〔2026-12-13 补 · 代码审查; R34/R149〕the web-search globe: live only when
   * a provider is configured; the toggle persists `client.webSearch.enabled`
   * and applies live.
   */
  webSearch?: {
    configured: boolean
    enabled: boolean
    onToggle: (next: boolean) => void
  } | undefined
}

export interface ComposerProps {
  /** Current draft text, owned by the shell. */
  value: string
  /** Called for every edit; also called with '' after a submit clears the field. */
  onChange: (text: string) => void
  /** Called with the draft on send; the shell decides queueing vs. a new turn. */
  onSubmit: (text: string) => void
  /** Called on Esc or the stop button while `status` is running. */
  onStop: () => void
  /** Turn state from the folded SessionView. */
  status: SessionStatus
  /** When set, the field is disabled and the matching hint is shown. */
  disabledReason?: ComposerDisabledReason | null | undefined
  /** Notice rendered for `awaiting-approval` (pure display, shell-owned copy). */
  blockedHint?: ReactNode | undefined
  /** Height cap in text lines; the field scrolls internally past it. Default 12. */
  maxLines?: number | undefined
  /** Settings entry invoked by the `no-model` hint's button. */
  onOpenSettings?: (() => void) | undefined
  /** Chips/panels the shell renders between the hints and the field (F2.11). */
  topSlot?: ReactNode | undefined
  /** The context-usage ring, ahead of dictation and send (Cherry's order). */
  contextUsage?: ReactNode | undefined
  /**
   * Which key sends (§9.4 遗留, general.sendKey): 'enter' (default) or
   * 'modEnter' (Ctrl/⌘+Enter sends, plain/Shift+Enter are newlines).
   */
  sendKey?: 'enter' | 'modEnter' | null | undefined
  /** First chance at every textarea keydown (the `@`/`/` panels); returning
   * true marks the key handled and skips the composer's Enter/Esc behaviour. */
  interceptKeyDown?: ((event: KeyboardEvent<HTMLTextAreaElement>) => boolean) | undefined
  /** Toolbar wiring (specs/web R99); the shell supplies the real actions. */
  toolbar?: ComposerToolbar | undefined
  /** R155 intake: dropped/pasted files hand to the shell's attachment path
   * (the paperclip's `addFiles`); absent = drag overlay and file paste off. */
  onIntakeFiles?: ((files: readonly File[]) => void) | undefined
  /** R155: the persisted custom composer height (px); null = the default. */
  composerHeight?: number | null | undefined
  /** R155: commits a resized height; null clears the custom height. */
  onComposerHeightChange?: ((height: number | null) => void) | undefined
  /** R155 (audit 3.6): fired for clicks on the aria-disabled send control —
   * 'empty' (the shell toasts the reason) or 'blocked' (its hint is visible). */
  onSendRejected?: ((reason: 'empty' | 'blocked') => void) | undefined
  /** R161 (card W-D): placeholder override; '' suppresses it while the ghost
   * suggestion is visible. Undefined = the default copy. */
  placeholder?: string | undefined
}

const CARD_CLASS =
  'pointer-events-auto relative w-full rounded-[20px] bg-[color:var(--bg)] pt-2 shadow-[var(--shadow-sm)]'

// R155 (Cherry's isDragging frame): a 2px dashed success border + 3% success
// tint replace the calm 0.5px border — separate strings, so no same-family
// utility tie decides the winner.
const CARD_CALM_CLASS = CARD_CLASS + ' border-[0.5px] border-[color:var(--border)]'
const CARD_DRAG_CLASS =
  CARD_CLASS +
  ' border-2 border-dashed border-[color:var(--success)] before:pointer-events-none before:absolute ' +
  'before:inset-0 before:z-5 before:rounded-[20px] before:bg-[color:var(--success)]/[0.03] before:content-[""]'

const HINT_CLASS =
  'mb-2 flex items-center justify-between gap-2 rounded-[var(--r-sm)] border border-[color:var(--accent-line)] ' +
  'bg-[color:var(--accent-soft)] px-3 py-1.5 text-[length:var(--fs-13)] text-[color:var(--text-2)]'

const TEXTAREA_CLASS =
  'box-border block w-full min-w-0 resize-none border-0 bg-transparent text-[length:var(--fs-14)] text-[color:var(--text)] ' +
  'placeholder:text-[color:var(--text-3)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60 '

const TOOLBAR_CLASS = 'relative z-2 flex h-10 shrink-0 flex-row justify-between gap-4 px-2 py-1.25'

const TOOL_ICON_CLASS = 'h-[18px] w-[18px]'

// Hover background is Cherry's accent tint (ComposerControlScaffolding's
// `hover:bg-accent`, card U-D) — the tint token, not --bg-hover.
const TOOL_BUTTON_CLASS =
  'flex size-[30px] flex-none cursor-pointer items-center justify-center rounded-full border-0 ' +
  'bg-transparent p-0 text-[color:var(--text-2)] transition-colors duration-150 ' +
  'hover:bg-[color:var(--accent-soft)] hover:text-[color:var(--text)] focus-visible:shadow-[var(--focus)] ' +
  'focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent'

const SEND_CLASS = 'flex size-[30px] shrink-0 items-center justify-center border-0 bg-transparent p-0 leading-none'

const MORE_MENU_CLASS =
  'absolute bottom-full left-0 z-20 mb-1 w-[168px] overflow-hidden rounded-[var(--r-md)] border ' +
  'border-[color:var(--border-strong)] bg-[color:var(--bg)] shadow-[var(--shadow-md)]'

const MORE_ITEM_CLASS =
  'flex w-full cursor-pointer items-center gap-2 border-0 bg-transparent px-3 py-1.5 text-left text-[length:var(--fs-13)] ' +
  'text-[color:var(--text)] hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const SETTINGS_CLASS =
  'cursor-pointer whitespace-nowrap rounded-[6px] border border-[color:var(--border-strong)] bg-[color:var(--bg)] ' +
  'px-2.5 py-1 text-[length:var(--fs-13)] text-[color:var(--text)] transition-colors hover:bg-[color:var(--bg-subtle)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

/** Visible text lines of the draft; an empty draft is one line. */
function lineCountOf(value: string): number {
  return value.length === 0 ? 1 : value.split('\n').length
}

/** A toolbar slot button (the paperclip / image entries, R99). */
function attachButton(part: string, label: string, icon: ReactNode, disabled: boolean, onPick: () => void): ReactNode {
  return (
    <button
      type="button"
      data-part={part}
      aria-label={label}
      title={label}
      disabled={disabled}
      className={TOOL_BUTTON_CLASS}
      onClick={onPick}
    >
      {icon}
    </button>
  )
}

/** The「＋」menu: the two trigger slots this repo can open (R99); closes on a
 * pointerdown outside and on Escape. */
function MoreMenu({
  onTrigger,
  apps,
  onOpenApp,
}: {
  onTrigger: (kind: 'mention' | 'skill') => void
  apps: readonly McpAppMenuEntry[]
  onOpenApp: ((entry: { serverId: string; resourceUri: string }) => void) | undefined
}): ReactNode {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const close = (): void => setOpen(false)
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (rootRef.current !== null && target instanceof Node && rootRef.current.contains(target)) {
        return
      }
      setOpen(false)
    }
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])
  const item = (part: string, token: string, label: string, kind: 'mention' | 'skill'): ReactNode => (
    <button
      type="button"
      role="menuitem"
      data-part={part}
      className={MORE_ITEM_CLASS}
      onClick={() => {
        onTrigger(kind)
        close()
      }}
    >
      <span aria-hidden="true" className="w-4 text-center [font-family:var(--mono)]">{token}</span>
      {label}
    </button>
  )
  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        data-part="composer-more"
        aria-label={t('app.chat.composer.moreMenu')}
        title={t('app.chat.composer.moreMenu')}
        aria-expanded={open}
        className={TOOL_BUTTON_CLASS}
        onClick={() => {
          setOpen((value) => !value)
        }}
      >
        <PlusIcon className={TOOL_ICON_CLASS} />
      </button>
      {open ? (
        <div data-part="composer-more-menu" role="menu" aria-label={t('app.chat.composer.moreMenu')} className={MORE_MENU_CLASS}>
          {item('composer-more-skill', '/', t('app.chat.composer.moreSkills'), 'skill')}
          {item('composer-more-mention', '@', t('app.chat.composer.moreMention'), 'mention')}
          {/* S-07 R35 (card R6.7): the「工具」group of App launcher entries. */}
          <McpAppMenuGroup
            entries={apps}
            onOpenApp={(entry) => {
              onOpenApp?.(entry)
            }}
            onCloseMenu={close}
          />
        </div>
      ) : null}
    </div>
  )
}

export function Composer({
  value,
  onChange,
  onSubmit,
  onStop,
  status,
  disabledReason = null,
  blockedHint,
  maxLines = 12,
  onOpenSettings,
  topSlot,
  contextUsage,
  sendKey = 'enter',
  interceptKeyDown,
  toolbar,
  onIntakeFiles,
  composerHeight = null,
  onComposerHeightChange,
  onSendRejected,
  placeholder,
}: ComposerProps): ReactNode {
  const { t } = useTranslation()
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null)
  const composingRef = useRef(false)

  const lineLimit = Math.max(1, maxLines)
  const isRunning = status === 'running'
  const blocked = disabledReason !== null && disabledReason !== undefined
  const canSubmit = !blocked && value.trim().length > 0
  const lineCount = lineCountOf(value)
  const clamped = lineCount > lineLimit

  // R155: intake (drag/paste) and editor sizing (auto-grow, custom height,
  // handle geometry) live in their own files.
  const intake = useComposerIntake({ onFiles: onIntakeFiles, value, onChange })
  const sizing = useComposerEditorSizing({
    textAreaRef,
    value,
    lineLimit,
    height: composerHeight,
    onHeightChange: onComposerHeightChange,
  })

  const submit = (): void => {
    if (!canSubmit) return
    onSubmit(value)
    onChange('')
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    // IME: keys belong to the input method until the candidate is confirmed —
    // neither the interceptor nor the send path may take that Enter.
    const composing = composingRef.current || event.nativeEvent.isComposing
    if (composing) return
    if (interceptKeyDown?.(event) === true) return
    if (event.key === 'Enter') {
      if (sendKey === 'modEnter') {
        // Ctrl/⌘+Enter sends; plain Enter (and Shift+Enter) stay newlines.
        if (event.ctrlKey || event.metaKey) {
          event.preventDefault()
          submit()
        }
        return
      }
      if (!event.shiftKey) {
        if (composing) return
        event.preventDefault()
        submit()
      }
      return
    }
    if (event.key === 'Escape' && isRunning) {
      event.preventDefault()
      onStop()
    }
  }

  // R155 (audit 3.7, Cherry SendMessageButton): title/aria-label carry the
  // ACTIVE sendKey shortcut, rendered like the shortcuts table (⌘/Ctrl).
  const mod = isApplePlatform(window.navigator.userAgent) ? '⌘' : 'Ctrl'
  const sendTitle = sendKey === 'modEnter' ? t('app.chat.composer.send.modEnter', { mod }) : t('app.chat.composer.send.enter')

  const pickFiles = toolbar?.onPickFiles
  const pickImages = toolbar?.onPickImages
  const trigger = toolbar?.onTrigger

  return (
    <div
      onDragEnter={intake.onDragEnter}
      onDragOver={intake.onDragOver}
      onDragLeave={intake.onDragLeave}
      onDrop={intake.onDrop}
      data-part="composer"
      data-status={status}
      data-disabled={blocked ? 'true' : 'false'}
      data-dragging={intake.dragging ? 'true' : 'false'}
      className={intake.dragging ? CARD_DRAG_CLASS : CARD_CALM_CLASS + (blocked ? ' opacity-80' : '')}
    >
      <ComposerResizeHandle sizing={sizing} />
      {blocked && disabledReason === 'no-model' ? (
        <div data-part="composer-blocked" role="status" className={HINT_CLASS}>
          <span>{t('app.chat.composer.blocked.noModel')}</span>
          <button
            type="button"
            data-part="composer-open-settings"
            className={SETTINGS_CLASS}
            onClick={() => {
              onOpenSettings?.()
            }}
          >
            {t('app.chat.composer.openSettings')}
          </button>
        </div>
      ) : null}
      {blocked && disabledReason === 'awaiting-approval' && blockedHint != null ? (
        <div data-part="composer-blocked" role="status">
          {blockedHint}
        </div>
      ) : null}
      {topSlot}
      <textarea
        ref={textAreaRef}
        data-slot="composer-input"
        data-lines={lineCount}
        data-clamped={clamped ? 'true' : 'false'}
        rows={1}
        aria-label={t('app.chat.composer.label')}
        placeholder={placeholder ?? t('app.chat.composer.placeholder')}
        value={value}
        disabled={blocked}
        onChange={(event) => {
          onChange(event.target.value)
        }}
        onKeyDown={handleKeyDown}
        onPaste={intake.onPaste}
        onCompositionStart={() => {
          composingRef.current = true
        }}
        onCompositionEnd={() => {
          composingRef.current = false
        }}
        style={{ padding: '6px 15px 0', lineHeight: 1.4 }}
        className={TEXTAREA_CLASS + (clamped ? 'overflow-y-auto' : 'overflow-y-hidden')}
      />
      <div className={TOOLBAR_CLASS}>
        {/* No `overflow-hidden`: the「＋」menu would clip to this row's 30px height. */}
        <div className="flex min-w-0 flex-1 items-center gap-1">
          {attachButton('composer-attach', t('app.chat.attach.pick'), <PaperclipIcon className={TOOL_ICON_CLASS} />, pickFiles === undefined, () => {
            pickFiles?.()
          })}
          {attachButton('composer-attach-image', t('app.chat.attach.pickImage'), <ImageIcon className={TOOL_ICON_CLASS} />, pickImages === undefined, () => {
            pickImages?.()
          })}
          {/* specs/settings R34 / specs/web R149: the globe is live when a
              provider is configured — pressed = enabled, clicking persists
              the toggle; unconfigured it renders disabled, settings-bound. */}
          <button
            type="button"
            data-part="composer-web-search"
            aria-label={t('app.chat.composer.webSearch')}
            title={
              toolbar?.webSearch === undefined || !toolbar.webSearch.configured
                ? t('app.chat.webSearch.unconfigured')
                : toolbar.webSearch.enabled
                  ? t('app.chat.webSearch.on')
                  : t('app.chat.webSearch.off')
            }
            aria-pressed={toolbar?.webSearch?.configured === true ? toolbar.webSearch.enabled : undefined}
            disabled={toolbar?.webSearch === undefined || !toolbar.webSearch.configured}
            className={
              TOOL_BUTTON_CLASS +
              // Card U-D (Cherry `aria-pressed:bg-accent`): the pressed
              // toggle takes the accent tint background + accent text.
              (toolbar?.webSearch?.configured === true && toolbar.webSearch.enabled
                ? ' !bg-[color:var(--accent-soft)] !text-[color:var(--accent)]'
                : '')
            }
            onClick={() => {
              toolbar?.webSearch?.onToggle(!(toolbar.webSearch.enabled))
            }}
          >
            <GlobeIcon className={TOOL_ICON_CLASS} />
          </button>
          {trigger !== undefined ? (
            <MoreMenu
              onTrigger={trigger}
              apps={toolbar?.apps ?? []}
              onOpenApp={toolbar?.onOpenApp}
            />
          ) : null}
        </div>
        <div className="flex flex-row items-center gap-1.5">
          {contextUsage}
          <button
            type="button"
            data-part="composer-dictation"
            aria-label={t('app.chat.composer.dictation')}
            title={t('app.chat.composer.dictation')}
            disabled
            className={TOOL_BUTTON_CLASS}
          >
            <MicIcon className={TOOL_ICON_CLASS} />
          </button>
          {isRunning && !blocked ? (
            <button
              type="button"
              data-part="composer-stop"
              aria-label={t('app.chat.composer.stop')}
              title={t('app.chat.composer.stop')}
              className={SEND_CLASS + ' cursor-pointer text-[color:var(--danger)]'}
              onClick={onStop}
            >
              <CirclePauseIcon className="h-5 w-5" />
            </button>
          ) : (
            <button
              type="button"
              data-part="composer-send"
              aria-label={sendTitle}
              title={sendTitle}
              aria-disabled={!canSubmit}
              className={
                SEND_CLASS +
                (canSubmit
                  ? ' cursor-pointer text-[color:var(--accent)]'
                  : ' cursor-not-allowed text-[color:var(--text-3)]')
              }
              onClick={() => {
                if (!canSubmit) {
                  onSendRejected?.(blocked ? 'blocked' : 'empty')
                  return
                }
                submit()
              }}
            >
              {/* Cherry's SendMessageButton: a filled round chip carrying the up
                  arrow; `bg-current` paints it with the button colour. */}
              <span aria-hidden="true" className="flex size-5 items-center justify-center rounded-full bg-current">
                <ArrowUpIcon className="h-4 w-4 text-[color:var(--bg)]" />
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
