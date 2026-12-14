/*
 * Shared rail avatar (specs/web R135, card R10.24): the one component behind
 * the rail's two landing points — `data-part="rail-top-avatar"` (browser,
 * Windows/Linux, macOS fullscreen, nav/RailTop.tsx) and
 * `data-part="rail-avatar"` (macOS desktop with a leading reserve,
 * nav/NavRail.tsx's bottom group). Clicking (not hovering) always navigates
 * to /settings/profile — the trigger is a TanStack Link. Hover or keyboard
 * focus opens the account hover card (`data-part="account-card"`, R135's
 * identity row + action rows). The card's actions reuse the account SDK the
 * profile page uses; the fresh `AccountState` answer feeds the shared store,
 * and the global-stream tap rides along so both stay current.
 *
 * macOS chrome rules (AGENTS.md): the card is a body-level portal, so it
 * occupies none of the rail's layout and nothing is drawn under the traffic
 * lights; the landing points keep their exact `data-part` names, positions
 * and outer structures, and no hand-written left inset exists anywhere.
 *
 * jsdom note: Radix's pointer/focus open sequence is flaky under fireEvent,
 * so tests open the card through the controlled `hoverCardOpen` prop; the
 * production path is the real HoverCard (hover and focus both open it —
 * Radix binds `pointerenter` and `focus` on the trigger).
 */
import { useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@infinia/v2-ui'

import { useOptionalApi } from '../chat/session/api.js'
import { useAccountState, setAccountState } from '../state/accountStore.js'
import { AccountStateSync, type AccountStateSyncProps } from '../settings/account/AccountStateSync.js'
import { AVATAR_DOT_CLASS } from './avatar.js'
import { ITEM_SHAPE, ITEM_TONE_IDLE } from './NavRail.js'

/** The hover card's content marker and the classes R135 pins verbatim. */
export const ACCOUNT_CARD_PART = 'account-card'
export const ACCOUNT_CARD_CLASS =
  'w-64 rounded-2xl border border-[color:var(--border)] bg-[color:var(--bg)] p-0 shadow-[var(--shadow-md)]'

/** The signed-in letter inside an accent dot: centred, on-accent colour. */
const DOT_TEXT_CLASS =
  'flex items-center justify-center text-[length:var(--fs-12)] font-medium text-[color:var(--text-on-accent)]'

/** The 32px identity dot of the hover card (R135; the rail's own dot is 24px). */
const IDENTITY_DOT_CLASS = 'flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[color:var(--accent)]'

/** Hover-card action rows: 32px tall, 8px radius, 13px text, on the 8px padding row. */
const ACTION_ITEM_CLASS =
  'flex h-8 w-full cursor-pointer items-center rounded-lg px-2 text-left text-[length:var(--fs-13)] transition-colors hover:bg-[color:var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

/** The action rows' in-flight circle. */
const SPINNER_CLASS = 'h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent'

export interface AccountAvatarProps {
  /** The landing point's marker: the rail top row's or the rail footer's. */
  dataPart: 'rail-top-avatar' | 'rail-avatar'
  /**
   * Controlled open state (tests): rendering the card content without the
   * flaky jsdom hover sequence. Undefined = the production hover/focus path.
   */
  hoverCardOpen?: boolean | undefined
  /** Observes open changes (tests pin the close-on-success contract). */
  onHoverCardOpenChange?: ((open: boolean) => void) | undefined
  /** Overrides the global stream's transport (tests inject a fake pump). */
  connect?: AccountStateSyncProps['connect']
}

/** First grapheme of a display name (the avatar dot's letter). */
export function displayNameInitial(displayName: string): string {
  return [...displayName][0] ?? ''
}

export function AccountAvatar({ dataPart, hoverCardOpen, onHoverCardOpenChange, connect }: AccountAvatarProps): ReactNode {
  const { t } = useTranslation()
  const api = useOptionalApi()
  const { state } = useAccountState()
  // Controlled when a test pins `hoverCardOpen`; otherwise Radix drives the
  // card through its own pointer/focus handlers mirrored into this state —
  // which is also how the actions close it after a successful call.
  const [openState, setOpenState] = useState(false)
  const handleOpenChange = (next: boolean): void => {
    setOpenState(next)
    onHoverCardOpenChange?.(next)
  }
  const [pending, setPending] = useState<'sign-in' | 'sign-out' | null>(null)
  const open = hoverCardOpen !== undefined ? hoverCardOpen : openState

  const account = state?.account ?? null
  const label = t('app.nav.avatar')
  const secondary =
    account !== null
      ? account.email
      : state?.state === 'authorizing'
        ? t('app.account.authorizing.name')
        : t('app.account.signedOut.name')

  /** Runs one account action; success applies the answer and closes the card. */
  const runAction = (kind: 'sign-in' | 'sign-out'): void => {
    if (api === null || pending !== null) return
    setPending(kind)
    const call = kind === 'sign-in' ? api.account.signIn() : api.account.signOut()
    call
      .then((next) => {
        setAccountState(next)
        handleOpenChange(false)
      })
      .catch(() => {
        // R135 names no error line for the card; the profile page carries the
        // coded alerts, so the card simply stays open for a retry.
      })
      .finally(() => {
        setPending(null)
      })
  }

  return (
    <>
      {/* The renderer's global-stream tap: this avatar surface keeps up with
          `account.updated` without a reload. */}
      <AccountStateSync connect={connect} />
      <HoverCard open={open} onOpenChange={handleOpenChange}>
        <HoverCardTrigger asChild>
          {/* Clicking (not hovering) always lands on the profile page. */}
          <Link
            to="/settings/$section"
            params={{ section: 'profile' }}
            data-part={dataPart}
            aria-label={label}
            title={label}
            className={[ITEM_SHAPE, ITEM_TONE_IDLE].join(' ')}
          >
            <span aria-hidden="true" className={account !== null ? `${AVATAR_DOT_CLASS} ${DOT_TEXT_CLASS}` : AVATAR_DOT_CLASS}>
              {account !== null ? <span aria-hidden="true">{displayNameInitial(account.displayName)}</span> : null}
            </span>
          </Link>
        </HoverCardTrigger>
        <HoverCardContent data-part={ACCOUNT_CARD_PART} className={ACCOUNT_CARD_CLASS}>
          <div className="flex flex-col">
            {/* Identity row: 32px dot, 14px/500 name, 12px email or status. */}
            <div className="flex items-center gap-3 p-3">
              <span aria-hidden="true" className={IDENTITY_DOT_CLASS}>
                {account !== null ? (
                  <span aria-hidden="true" className="text-[length:var(--fs-14)] font-medium text-[color:var(--text-on-accent)]">
                    {displayNameInitial(account.displayName)}
                  </span>
                ) : null}
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-[length:var(--fs-14)] font-medium leading-5 text-[color:var(--text)]">
                  {account !== null ? account.displayName : secondary}
                </span>
                {account !== null ? (
                  <span className="truncate text-[length:var(--fs-12)] leading-4 text-[color:var(--text-2)]">{secondary}</span>
                ) : null}
              </span>
            </div>
            <div role="separator" aria-orientation="horizontal" className="h-px w-full border-t-[0.5px] border-solid border-[color:var(--border)]" />
            {/* Action rows: 8px padding, 32px items. */}
            <div className="flex flex-col p-2">
              {state?.state === 'signed-in' ? (
                <button
                  type="button"
                  data-part="account-card-sign-out"
                  disabled={pending !== null}
                  onClick={() => {
                    runAction('sign-out')
                  }}
                  className={`${ACTION_ITEM_CLASS} text-[color:var(--danger)]`}
                >
                  {pending === 'sign-out' ? <span aria-hidden="true" className={SPINNER_CLASS} /> : null}
                  {t('app.account.signOut')}
                </button>
              ) : null}
              {state === null || state.state === 'signed-out' ? (
                <button
                  type="button"
                  data-part="account-card-sign-in"
                  disabled={pending !== null}
                  onClick={() => {
                    runAction('sign-in')
                  }}
                  className={`${ACTION_ITEM_CLASS} text-[color:var(--accent)]`}
                >
                  {pending === 'sign-in' ? <span aria-hidden="true" className={SPINNER_CLASS} /> : null}
                  {t('app.account.signIn')}
                </button>
              ) : null}
              <Link
                to="/settings/$section"
                params={{ section: 'profile' }}
                data-part="account-card-settings"
                onClick={() => {
                  handleOpenChange(false)
                }}
                className={`${ACTION_ITEM_CLASS} text-[color:var(--text)]`}
              >
                {t('app.account.settings')}
              </Link>
            </div>
          </div>
        </HoverCardContent>
      </HoverCard>
    </>
  )
}
