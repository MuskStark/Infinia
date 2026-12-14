import { useEffect, useState } from 'react'

import { Notice, Spinner } from '../../components/ui.js'
import { useI18n, type Messages } from '../../i18n/index.js'
import { useRoute } from '../../lib/router.js'
import { errorKeyOf } from '../../lib/errors.js'
import { confirmVerification } from './auth-api.js'
import { AuthButtonLink, AuthLayout } from './AuthLayout.js'

/*
 * The email verification page (specs/website R14; specs/account R13's link
 * shape): the token comes from the address bar and the confirm call runs the
 * moment the page opens. The page never redirects a signed-in visitor.
 */

type VerifyState =
  | { phase: 'confirming' }
  | { phase: 'done'; email: string }
  | { phase: 'failed'; messageKey: keyof Messages }

export function VerifyPage() {
  const { t } = useI18n()
  const { query } = useRoute()
  const token = query.get('token')
  const [state, setState] = useState<VerifyState>({ phase: 'confirming' })

  useEffect(() => {
    if (token === null || token === '') {
      setState({ phase: 'failed', messageKey: 'error.INVALID_TOKEN' })
      return
    }
    let live = true
    confirmVerification({ token })
      .then((account) => {
        if (live) setState({ phase: 'done', email: account.email })
      })
      .catch((error: unknown) => {
        if (live) setState({ phase: 'failed', messageKey: errorKeyOf(error) })
      })
    return () => {
      live = false
    }
  }, [token])

  return (
    <AuthLayout titleKey="page.title.verify">
      {state.phase === 'confirming' && (
        <div className="flex justify-center">
          <Spinner />
        </div>
      )}
      {state.phase === 'done' && (
        <div data-part="auth-notice" className="flex flex-col items-center gap-4 text-center">
          <p className="text-sm leading-6 text-[color:var(--text-2)]">{t('auth.verify.done', { email: state.email })}</p>
          <AuthButtonLink to="/account" label={t('auth.verify.toAccount')} />
        </div>
      )}
      {state.phase === 'failed' && (
        <div className="flex flex-col gap-4">
          <Notice kind="error">{t(state.messageKey)}</Notice>
          <AuthButtonLink to="/" label={t('auth.verify.backHome')} />
        </div>
      )}
    </AuthLayout>
  )
}
