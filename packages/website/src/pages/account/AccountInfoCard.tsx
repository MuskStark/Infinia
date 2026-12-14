import { useState } from 'react'

import { Button, Notice } from '../../components/ui.js'
import { useI18n, type Messages } from '../../i18n/index.js'
import { api } from '../../lib/api.js'
import { errorKeyOf } from '../../lib/errors.js'
import { formatDate } from '../../lib/format.js'
import { navigate } from '../../lib/router.js'
import { useSite } from '../../lib/site.js'
import { AccountCard } from './AccountCard.js'

/**
 * The account card of the right column (specs/website R20): the creation
 * date, the email, and the full-width sign-out button that ends the portal
 * session and returns to the front page.
 */
export function AccountInfoCard() {
  const { t, language } = useI18n()
  const { account, setAccount } = useSite()
  const [busy, setBusy] = useState(false)
  const [errorKey, setErrorKey] = useState<keyof Messages | null>(null)

  if (account === null) return null

  async function signOut(): Promise<void> {
    setBusy(true)
    setErrorKey(null)
    try {
      await api.post('/api/v1/auth/sign-out')
      // `navigate` runs before the state update flushes, so the guard effect
      // of this page never redirects to the sign-in form on the way out.
      setAccount(null)
      navigate('/')
    } catch (error) {
      setErrorKey(errorKeyOf(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AccountCard title={t('account.card.info')}>
      <div className="flex flex-col gap-4">
        {errorKey !== null && <Notice kind="error">{t(errorKey)}</Notice>}
        <dl className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[13px] text-[color:var(--text-3)]">{t('account.info.createdAt')}</dt>
            <dd className="text-sm text-[color:var(--text)]">{formatDate(account.createdAt, language)}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[13px] text-[color:var(--text-3)]">{t('account.info.email')}</dt>
            <dd className="text-sm text-[color:var(--text)]">{account.email}</dd>
          </div>
        </dl>
        <Button variant="secondary" className="w-full" busy={busy} onClick={() => void signOut()}>
          {t('account.info.signOut')}
        </Button>
      </div>
    </AccountCard>
  )
}
