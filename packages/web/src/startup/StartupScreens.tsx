/*
 * The three F6.1 gate screens (the ui-v1 mockup (archived outside the repository)「boot / first-run」:
 * `.center .box` with the app mark, boot-light / bootfail-light /
 * the in-app notice). All copy rides i18n; the screens are pure renders —
 * the state machine lives in StartupGate.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { AppLogo } from '../app/AppLogo.js'

/** The app mark shared by the boot, failure and setup screens. */
function LogoMark(): ReactNode {
  return <AppLogo data-part="startup-logo" className="mx-auto mb-4 h-[84px] w-[84px] select-none" />
}

function CenterCard({ children }: { children: ReactNode }): ReactNode {
  return (
    <div className="grid min-h-screen place-items-center bg-background text-foreground">
      <div className="w-full max-w-[560px] px-6 pb-[60px] text-center">{children}</div>
    </div>
  )
}

export interface StartupBootingProps {
  /** Consecutive failures so far; 0 on the very first attempt. */
  attempt: number
  /** Auto-retry ceiling the gate was configured with. */
  retryLimit: number
}

/** Waiting state: brand, an indeterminate progress bar, a retry hint. */
export function StartupBooting({ attempt, retryLimit }: StartupBootingProps): ReactNode {
  const { t } = useTranslation()
  return (
    <CenterCard>
      <LogoMark />
      <h1 className="text-[length:var(--fs-15)] font-semibold" data-part="startup-boot-title">
        {t('app.startup.boot.title')}
      </h1>
      <div
        className="mx-auto my-[18px] h-1 max-w-[280px] overflow-hidden rounded-full bg-[color:var(--bg-muted)]"
        role="progressbar"
        aria-label={t('app.startup.boot.title')}
      >
        <div className="h-full w-[62%] animate-pulse rounded-full bg-[color:var(--bg-inverse)]" />
      </div>
      {attempt > 0 ? (
        <p className="text-[length:var(--fs-13)] text-[color:var(--text-3)]" role="status">
          {t('app.startup.boot.retrying', { attempt, limit: retryLimit })}
        </p>
      ) : null}
    </CenterCard>
  )
}

export interface StartupFailureProps {
  /** Why health check failed — the error's own message. */
  reason: string
  /** Auto-retry gave up after this many consecutive failures. */
  retryLimit: number
  onRetry(): void
}

/** Failure state: the reason, the stopped-auto-retry note, a manual retry. */
export function StartupFailure({ reason, retryLimit, onRetry }: StartupFailureProps): ReactNode {
  const { t } = useTranslation()
  return (
    <CenterCard>
      <LogoMark />
      <h1 className="text-[length:var(--fs-15)] font-semibold" data-part="startup-failed-title">
        {t('app.startup.failed.title')}
      </h1>
      <p className="mt-2 text-[length:var(--fs-13)] text-[color:var(--text-2)]">
        {t('app.startup.failed.autoStopped', { limit: retryLimit })}
      </p>
      <p
        data-part="startup-failed-reason"
        className="mx-auto mt-4 max-w-[520px] rounded-[10px] border border-[color:var(--border)] bg-[color:var(--bg-subtle)] px-3 py-2 text-left font-mono text-[length:var(--fs-12)] text-[color:var(--text-2)]"
      >
        {reason}
      </p>
      <div className="mt-5 flex justify-center">
        <button
          type="button"
          data-part="startup-retry"
          onClick={onRetry}
          className="h-8 cursor-pointer rounded-[var(--r-sm)] bg-[color:var(--bg-inverse)] px-4 text-[length:var(--fs-13)] font-medium text-[color:var(--bg)] transition-opacity hover:opacity-90"
        >
          {t('app.startup.failed.retry')}
        </button>
      </div>
    </CenterCard>
  )
}

/**
 * Token-missing state (F6.1): the page was opened directly in a browser while
 * the host injects `window.__INFINIA__` with an empty token — explain that the
 * app must be opened from inside the desktop/host shell.
 */
export function StartupNoToken(): ReactNode {
  const { t } = useTranslation()
  return (
    <CenterCard>
      <LogoMark />
      <h1 className="text-[length:var(--fs-15)] font-semibold" data-part="startup-no-token-title">
        {t('app.startup.noToken.title')}
      </h1>
      <p className="mt-2 text-[length:var(--fs-13)] text-[color:var(--text-2)]">
        {t('app.startup.noToken.hint')}
      </p>
    </CenterCard>
  )
}
