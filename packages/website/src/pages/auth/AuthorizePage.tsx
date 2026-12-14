import { useEffect, useMemo, useState } from 'react'

import { Button, Card, Notice } from '../../components/ui.js'
import { useI18n, type Messages } from '../../i18n/index.js'
import { navigate, useDocumentTitle, useRoute } from '../../lib/router.js'
import { errorKeyOf } from '../../lib/errors.js'
import { useSite } from '../../lib/site.js'
import { authorize, denyAuthorization } from './auth-api.js'
import { AuthEmpty, AuthShell } from './AuthLayout.js'
import { readAuthorizeRequest, redirectTo } from './model.js'

/*
 * The desktop app's authorization page (specs/website R19, E10; specs/account
 * S-24's OAuth routes): the PKCE request comes from the address bar, anything
 * that is not the built-in desktop client at a loopback address is refused
 * without a single request, and a signed-out visitor is first sent to
 * sign-in with the original address as `return_to`. The answer is a
 * `redirectTo` the page itself navigates to — the loopback listener serves
 * no CORS, so the browser could not follow a cross-origin redirect.
 */

export function AuthorizePage() {
  const { t } = useI18n()
  const { path, query } = useRoute()
  const { account } = useSite()
  useDocumentTitle(t('page.title.authorize'))
  const request = useMemo(() => readAuthorizeRequest(query), [query])
  const [busy, setBusy] = useState<'authorize' | 'deny' | null>(null)
  const [errorKey, setErrorKey] = useState<keyof Messages | null>(null)

  const signedOut = account === null
  const returnTo = path + window.location.search
  useEffect(() => {
    if (request.ok && signedOut) navigate(`/auth/sign-in?return_to=${encodeURIComponent(returnTo)}`, { replace: true })
  }, [request.ok, signedOut, returnTo])

  if (!request.ok) return <InvalidRequestCard />
  if (signedOut) return <AuthEmpty />

  async function handleAllow() {
    if (!request.ok || busy !== null) return
    setBusy('authorize')
    setErrorKey(null)
    try {
      const redirect = await authorize(request.request)
      redirectTo(redirect.redirectTo)
    } catch (error) {
      setBusy(null)
      setErrorKey(errorKeyOf(error))
    }
  }

  async function handleDeny() {
    if (!request.ok || busy !== null) return
    setBusy('deny')
    setErrorKey(null)
    try {
      const redirect = await denyAuthorization({ redirectUri: request.request.redirectUri, state: request.request.state })
      redirectTo(redirect.redirectTo)
    } catch (error) {
      setBusy(null)
      setErrorKey(errorKeyOf(error))
    }
  }

  return (
    <AuthShell>
      <div data-part="authorize-card" className="w-full max-w-[420px]">
        <Card>
          <div className="flex flex-col items-center text-center">
            <img src="/infinia-logo.svg" alt="" className="h-10 w-10" />
            <h1 className="mt-4 text-xl font-semibold text-[color:var(--text)]">{t('auth.authorize.title')}</h1>
            <p className="mt-2 text-sm leading-6 text-[color:var(--text-2)]">{t('auth.authorize.scope')}</p>
          </div>
          {errorKey !== null && (
            <div className="mt-4">
              <Notice kind="error">{t(errorKey)}</Notice>
            </div>
          )}
          <div className="mt-6 flex items-center gap-3 rounded-xl border border-[color:var(--border)] p-3">
            {account.avatarUrl === null ? (
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[color:var(--accent-soft)] text-sm font-semibold text-[color:var(--accent)]">
                {account.displayName.slice(0, 1).toUpperCase()}
              </span>
            ) : (
              <img src={account.avatarUrl} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" />
            )}
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-[color:var(--text)]">{account.displayName}</p>
              <p className="truncate text-[13px] text-[color:var(--text-2)]">{account.email}</p>
            </div>
          </div>
          <div className="mt-6 flex flex-col gap-3">
            <Button type="button" busy={busy === 'authorize'} disabled={busy !== null} onClick={handleAllow}>
              {t('auth.authorize.allow')}
            </Button>
            <Button type="button" variant="secondary" busy={busy === 'deny'} disabled={busy !== null} onClick={handleDeny}>
              {t('auth.authorize.deny')}
            </Button>
          </div>
        </Card>
      </div>
    </AuthShell>
  )
}

/** The card for a request that failed its shape check — nothing is ever sent (R19). */
function InvalidRequestCard() {
  const { t } = useI18n()
  return (
    <AuthShell>
      <div data-part="authorize-error" className="w-full max-w-[420px]">
        <Card>
          <div className="flex flex-col items-center text-center">
            <img src="/infinia-logo.svg" alt="" className="h-10 w-10" />
            <h1 className="mt-4 text-xl font-semibold text-[color:var(--text)]">{t('auth.authorize.invalidTitle')}</h1>
            <p className="mt-2 text-sm leading-6 text-[color:var(--text-2)]">{t('auth.authorize.invalidDescription')}</p>
          </div>
        </Card>
      </div>
    </AuthShell>
  )
}
