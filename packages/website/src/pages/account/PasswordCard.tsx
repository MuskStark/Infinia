import { useState } from 'react'

import { ApiError } from '../../lib/api.js'
import { Button, Field, Input, Notice } from '../../components/ui.js'
import { useI18n, type Messages } from '../../i18n/index.js'
import { api } from '../../lib/api.js'
import { errorKeyOf } from '../../lib/errors.js'
import { AccountCard } from './AccountCard.js'

type NoticeState = { kind: 'success' | 'error'; key: keyof Messages }

/**
 * The change-password card (specs/website R20, account S-24 R11): the two
 * password fields with the new length checked on the client; the cloud's
 * error codes land under the field they belong to.
 */
export function PasswordCard() {
  const { t } = useI18n()
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [currentError, setCurrentError] = useState<keyof Messages | ''>('')
  const [newError, setNewError] = useState<keyof Messages | ''>('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<NoticeState | null>(null)

  async function submit(): Promise<void> {
    setCurrentError('')
    setNewError('')
    setNotice(null)
    if (newPassword.length < 8 || newPassword.length > 128) {
      setNewError('account.password.newInvalid')
      return
    }
    setBusy(true)
    try {
      await api.post('/api/v1/auth/password', { currentPassword, newPassword })
      setNotice({ kind: 'success', key: 'account.password.changed' })
      setCurrentPassword('')
      setNewPassword('')
    } catch (error) {
      if (error instanceof ApiError && error.code === 'INVALID_CREDENTIALS') setCurrentError('error.INVALID_CREDENTIALS')
      else if (error instanceof ApiError && error.code === 'INVALID_PASSWORD') setNewError('error.INVALID_PASSWORD')
      else setNotice({ kind: 'error', key: errorKeyOf(error) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <AccountCard title={t('account.card.password')}>
      <form className="flex flex-col gap-4" onSubmit={(event) => event.preventDefault()}>
        {notice !== null && <Notice kind={notice.kind}>{t(notice.key)}</Notice>}
        <Field id="account-password-current" label={t('account.password.current')} error={currentError === '' ? '' : t(currentError)}>
          <Input
            id="account-password-current"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(event) => {
              setCurrentPassword(event.target.value)
              setCurrentError('')
            }}
          />
        </Field>
        <Field id="account-password-new" label={t('account.password.new')} error={newError === '' ? '' : t(newError)}>
          <Input
            id="account-password-new"
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => {
              setNewPassword(event.target.value)
              setNewError('')
            }}
          />
        </Field>
        <div>
          <Button variant="secondary" busy={busy} onClick={() => void submit()}>
            {t('account.password.submit')}
          </Button>
        </div>
      </form>
    </AccountCard>
  )
}
