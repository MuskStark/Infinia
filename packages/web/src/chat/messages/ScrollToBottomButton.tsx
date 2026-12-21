/*
 * Floating scroll-to-bottom button (card V-C, specs/web R156 · E279, audit
 * 1.15; Cherry Studio's list/MessageVirtualList.tsx ScrollToBottomButton —
 * AGPL-3.0 read-only reference, measurements only, not copied): a centred
 * 36px round outline button with a 20px ArrowDown glyph, a translucent
 * blurred surface and Cherry's two-layer shadow (the light/dark pair lives
 * in chat-prefs.css `.infinia-scroll-to-bottom`, switched by the
 * `[data-theme='dark']` attribute). The layer is absolutely positioned
 * against the scroll region's wrapper (the `relative` box around the
 * region in ChatLayout — V-V real-render fix: anchored to the section the
 * button painted BEHIND the z-10 composer wrap and never showed), so it
 * escapes the scroll region's clip and never scrolls with the transcript,
 * and its bottom edge is the transcript's, just above the composer; the
 * bottom offset is `max(24px, the list's bottom padding)` (Cherry's
 * scrollToBottomButtonBottomOffset). MessageList renders it only while
 * R40's pin is disarmed; clicking drives the existing `scrollToBottom` seam
 * and the follower's next `sync` re-arms the pin, which hides the button.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Glyph } from './icons.js'

/** `max(24, bottomPadding)` (Cherry); this list's bottom padding is pb-3 = 12px. */
const BOTTOM_OFFSET = 'max(24px, 0.75rem)'

/** The arrow glyph mirrors ArrowUpIcon's geometry, pointing down. */
function ArrowDownIcon({ className }: { className?: string | undefined }): ReactNode {
  return (
    <Glyph className={className}>
      <path d="M12 5v14M5.5 12.5 12 19l6.5-6.5" />
    </Glyph>
  )
}

/** Cherry's outline button, 36px round, translucent + blurred. */
const BUTTON_CLASS =
  'infinia-scroll-to-bottom pointer-events-auto grid h-9 w-9 rounded-full cursor-pointer ' +
  'place-items-center border-[0.5px] border-[color:var(--border)] p-0 text-[color:var(--text)] ' +
  'bg-[color:color-mix(in_srgb,var(--bg)_95%,transparent)] backdrop-blur-sm ' +
  'transition-[background-color,color,box-shadow] duration-200 ease-out ' +
  'hover:bg-[color:var(--bg)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

export function ScrollToBottomButton({ onClick }: { onClick: () => void }): ReactNode {
  const { t } = useTranslation()
  const label = t('app.chat.messages.backToBottom')
  return (
    // pointer-events-none layer: only the button itself takes the pointer,
    // so the transcript behind stays clickable (Cherry's button layer).
    <div
      data-part="scroll-to-bottom-button-layer"
      className="pointer-events-none absolute inset-x-0 z-[5] flex justify-center"
      style={{ bottom: BOTTOM_OFFSET }}
    >
      <button
        type="button"
        data-part="scroll-to-bottom-button"
        aria-label={label}
        title={label}
        onClick={onClick}
        className={BUTTON_CLASS}
      >
        <ArrowDownIcon className="h-5 w-5" />
      </button>
    </div>
  )
}
