/*
 * New-session empty state (card F2.2; card U4 aligned it with the Cherry
 * reference, specs/web R84).
 *
 * Ported from Cherry Studio
 * `src/renderer/components/chat/shell/ConversationGreeting.tsx`
 * (main@d8130a121a27e6cab56139b4d9b5ea42b7b25cca, AGPL-3.0): the centered
 * greeting column (full-height flex column, centered content) and its
 * invitation-not-no-data framing are upstream.
 * Modified by Infinia, 2026: the assistant avatar/image fallbacks and the
 * `useChatBottomOverlayInset` dock-padding hook are dropped — this state
 * shows the app logo in a rounded tile (standing in for the upstream agent
 * avatar, card R84) and one invitation heading. The time-of-day greeting,
 * workspace note, suggestion cards and the R27 primary button were removed
 * by card U4 (R80's revised new-session entry point owns that action now;
 * the suggestion→draft hand-off went with them).
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { AppLogo } from '../../app/AppLogo.js'

export function EmptyState(): ReactNode {
  const { t } = useTranslation()
  return (
    <div
      data-part="empty-state"
      data-testid="conversation-greeting"
      className="flex h-full w-full flex-col items-center justify-center gap-4 px-6 pb-[120px] text-center"
    >
      {/* R84: the rounded app-logo tile above the greeting. */}
      <div
        data-part="empty-logo"
        aria-hidden="true"
        className="flex h-14 w-14 items-center justify-center overflow-hidden rounded-[16px] bg-[color:var(--accent-soft)]"
      >
        <AppLogo data-part="empty-logo-img" className="h-8 w-8" />
      </div>
      <h2
        data-part="empty-welcome"
        className="m-0 text-[length:var(--fs-18)] font-medium text-[color:var(--text)]"
      >
        {t('app.chat.empty.welcome')}
      </h2>
    </div>
  )
}
