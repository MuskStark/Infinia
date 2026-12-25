/*
 * 「账号」card of the settings profile page (specs/web R134, card R10.24;
 * state machine + error codes from specs/account): one identity row (40px
 * accent dot, 14px/500 name slot, 13px email, the email-verification tag)
 * whose right side and follow-ups follow the three states — signed-out
 * (primary sign-in button), authorizing (spinner + cancel, reopen the
 * authorization page in the system browser) and signed-in (display name,
 * sign out, open the account center). `lastErrorCode` and failed actions
 * render one coded alert line — the server's English developer message is
 * never shown. Every action takes the answering `AccountState` as the truth
 * (pushed `account.updated` frames land through `AccountStateSync` too).
 * Before the first state arrives the card shows one loading row; a failed
 * load shows the alert with a retry. Without an Api provider (bare
 * previews) the card draws the signed-out shape with the actions disabled.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { ApiError } from '@infinia/v2-client'
import type { AccountState } from '@infinia/v2-protocol'

import { useOptionalApi } from '../../chat/session/api.js'
import { reloadAccountState, setAccountState, type AccountStatus } from '../../state/accountStore.js'
import { displayNameInitial } from '../../nav/AccountAvatar.js'
import { useOptionalPlatform } from '../../platform/PlatformProvider.js'
import { ACTION_BUTTON_CLASS, Hint, PRIMARY_BUTTON_CLASS } from '../controls.js'
import { SettingDivider, SettingGroup, SettingRow, SettingTitle } from '../appearance/primitives.js'

/** The official cloud origin when no custom one is configured (specs/account 概念). */
export const DEFAULT_CLOUD_URL = 'https://www.infinia.fyi'

const ERROR_CLASS = 'text-[length:var(--fs-13)] text-[color:var(--danger)]'
/** Text-only action under the identity row (R134: 重新打开授权页 / 账号中心). */
export const TEXT_BUTTON_CLASS =
  'cursor-pointer self-start rounded-[var(--r-sm)] text-left text-[length:var(--fs-13)] text-[color:var(--accent)] underline-offset-2 hover:underline focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

/** The 40px identity dot: accent when signed in, hollow/light otherwise. */
const PAGE_DOT_CLASS =
  'flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[length:var(--fs-16)] font-medium'
const PAGE_DOT_SIGNED_IN = `${PAGE_DOT_CLASS} bg-[color:var(--accent)] text-[color:var(--text-on-accent)]`
const PAGE_DOT_SIGNED_OUT = `${PAGE_DOT_CLASS} border border-[color:var(--border-strong)] bg-[color:var(--bg-subtle)] text-[color:var(--text-3)]`

const VERIFIED_TAG_CLASS = 'rounded-md bg-[color:var(--bg-muted)] px-1.5 py-0.5 text-xs text-[color:var(--text-2)]'

/** The identity row's and action items' in-flight circle. */
const SPINNER_CLASS = 'h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent'

/** The server error codes that have a line of their own; every other code reads the generic one. */
const ACCOUNT_ERROR_CODES = [
  'INVALID_GRANT',
  'UNAUTHORIZED',
  'UNPROCESSABLE_CLOUD_UNCONFIGURED',
  'UPSTREAM_STORE_FAILED',
  'UPSTREAM_MAIL_FAILED',
  'ACCOUNT_CONFLICT',
] as const

/** Localized line for a failure; codes without a line of their own take the generic one. */
export function accountErrorLine(code: string, t: TFunction): string {
  return (ACCOUNT_ERROR_CODES as readonly string[]).includes(code)
    ? t(`app.account.error.${code}` as 'app.account.error.generic')
    : t('app.account.error.generic')
}

type AccountActionKind = 'sign-in' | 'cancel' | 'sign-out'

export interface AccountCardProps {
  status: AccountStatus
  state: AccountState | null
  /** The configured cloud origin ('' = the official default), for the account center. */
  cloudUrl: string
}

export function AccountCard({ status, state, cloudUrl }: AccountCardProps): ReactNode {
  const { t } = useTranslation()
  const api = useOptionalApi()
  const platform = useOptionalPlatform()
  const [pending, setPending] = useState<AccountActionKind | null>(null)
  const [actionErrorCode, setActionErrorCode] = useState<string | null>(null)

  const account = state?.account ?? null
  const authorizing = state?.authorizing ?? null
  const cloudOrigin = cloudUrl !== '' ? cloudUrl : DEFAULT_CLOUD_URL

  /** Runs one account action; the answering `AccountState` becomes the truth. */
  const runAction = (kind: AccountActionKind, call: () => Promise<AccountState>): void => {
    if (api === null || pending !== null) return
    setActionErrorCode(null)
    setPending(kind)
    call()
      .then((next) => {
        setPending(null)
        setAccountState(next)
      })
      .catch((error: unknown) => {
        setActionErrorCode(error instanceof ApiError ? error.code : 'NETWORK_FAILED')
        setPending(null)
      })
  }

  /** The one coded alert line: the newest action failure wins over `lastErrorCode`. */
  const errorCode = actionErrorCode ?? state?.lastErrorCode ?? null

  return (
    <div data-part="account-page-card">
      <SettingGroup testId="account-card">
        <SettingTitle>{t('app.account.card.account')}</SettingTitle>
        <SettingDivider />
        {state === null && status === 'loading' && api !== null ? (
          // Before the first state arrives: one honest loading row.
          <div data-part="account-loading" className="flex items-center gap-2 py-2">
            <span aria-hidden="true" className={SPINNER_CLASS} />
          </div>
        ) : null}
        {state === null && status === 'failed' ? (
          <div className="flex flex-col items-start gap-1 py-2">
            <p role="alert" data-part="account-load-failed" className={ERROR_CLASS}>
              {t('app.account.loadFailed')}
            </p>
            <button
              type="button"
              data-part="account-retry"
              onClick={() => {
                if (api !== null) reloadAccountState(api)
              }}
              className={ACTION_BUTTON_CLASS}
            >
              {t('app.account.retry')}
            </button>
          </div>
        ) : null}
        {state !== null ? (
          <SettingRow testId="account-identity">
            <div className="flex min-w-0 items-center gap-3">
              <span aria-hidden="true" className={account !== null ? PAGE_DOT_SIGNED_IN : PAGE_DOT_SIGNED_OUT}>
                {account !== null ? displayNameInitial(account.displayName) : null}
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="flex min-w-0 items-center gap-2 text-[length:var(--fs-14)] font-medium leading-5 text-[color:var(--text)]">
                  {account !== null ? (
                    <span className="truncate">{account.displayName}</span>
                  ) : state.state === 'authorizing' ? (
                    <span className="flex items-center gap-2">
                      <span aria-hidden="true" className={SPINNER_CLASS} />
                      <span className="truncate">{t('app.account.authorizing.name')}</span>
                    </span>
                  ) : (
                    <span className="truncate">{t('app.account.signedOut.name')}</span>
                  )}
                  {account !== null ? (
                    <span data-part="account-verified-tag" className={VERIFIED_TAG_CLASS}>
                      {account.emailVerified ? t('app.account.emailVerified') : t('app.account.emailUnverified')}
                    </span>
                  ) : null}
                </span>
                {account !== null ? (
                  <span className="truncate text-[length:var(--fs-13)] leading-5 text-[color:var(--text-2)]">{account.email}</span>
                ) : null}
              </span>
            </div>
            {state.state === 'signed-out' ? (
              <button
                type="button"
                data-part="account-sign-in"
                disabled={api === null || pending !== null}
                onClick={() => {
                  if (api !== null) runAction('sign-in', () => api.account.signIn())
                }}
                className={PRIMARY_BUTTON_CLASS}
              >
                {t('app.account.signIn')}
              </button>
            ) : null}
            {state.state === 'authorizing' ? (
              <button
                type="button"
                data-part="account-cancel"
                disabled={pending !== null}
                onClick={() => {
                  if (api !== null) runAction('cancel', () => api.account.cancelSignIn())
                }}
                className={ACTION_BUTTON_CLASS}
              >
                {t('app.account.cancel')}
              </button>
            ) : null}
            {state.state === 'signed-in' ? (
              <button
                type="button"
                data-part="account-sign-out"
                disabled={pending !== null}
                onClick={() => {
                  if (api !== null) runAction('sign-out', () => api.account.signOut())
                }}
                className={ACTION_BUTTON_CLASS}
              >
                {t('app.account.signOut')}
              </button>
            ) : null}
          </SettingRow>
        ) : null}
        {/* The row's follow-ups, per state (R134). */}
        {state !== null && state.state === 'signed-out' ? <Hint>{t('app.account.signInHint')}</Hint> : null}
        {state !== null && state.state === 'authorizing' && authorizing !== null ? (
          <>
            <Hint>{t('app.account.authorizingHint')}</Hint>
            <button
              type="button"
              data-part="account-reopen-authorize"
              onClick={() => {
                void platform.openExternal(authorizing.authorizeUrl)
              }}
              className={TEXT_BUTTON_CLASS}
            >
              {t('app.account.reopenAuthorize')}
            </button>
          </>
        ) : null}
        {state !== null && state.state === 'signed-in' ? (
          <>
            <button
              type="button"
              data-part="account-open-center"
              onClick={() => {
                void platform.openExternal(`${cloudOrigin}/account`)
              }}
              className={TEXT_BUTTON_CLASS}
            >
              {t('app.account.openAccountCenter')}
            </button>
            {state.offline === true ? <Hint>{t('app.account.offlineHint')}</Hint> : null}
          </>
        ) : null}
        {errorCode !== null ? (
          <p role="alert" data-part="account-error" className={ERROR_CLASS}>
            {accountErrorLine(errorCode, t)}
          </p>
        ) : null}
      </SettingGroup>
    </div>
  )
}
