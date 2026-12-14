import { AccountSchema } from '@infinia/v2-protocol'
import { useState } from 'react'

import { Button, Field, Input, Notice, Tag } from '../../components/ui.js'
import { useI18n, type Messages } from '../../i18n/index.js'
import { api } from '../../lib/api.js'
import { errorKeyOf } from '../../lib/errors.js'
import { useSite } from '../../lib/site.js'
import { AccountCard } from './AccountCard.js'

/** The label / status pair a card shows above its fields. */
type NoticeState = { kind: 'success' | 'error'; key: keyof Messages }

/**
 * The profile card (specs/website R20): the display name with its save
 * button, and the email with its verification status — the verify action
 * appears only while the mail transport is configured.
 */
export function ProfileCard() {
  const { t } = useI18n()
  const { account, config, setAccount } = useSite()
  const [name, setName] = useState(account?.displayName ?? '')
  const [saving, setSaving] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [nameError, setNameError] = useState<keyof Messages | ''>('')
  const [notice, setNotice] = useState<NoticeState | null>(null)

  if (account === null) return null

  async function save(): Promise<void> {
    const displayName = name.trim()
    if (displayName.length < 1 || displayName.length > 32) {
      setNameError('account.profile.displayNameInvalid')
      return
    }
    setSaving(true)
    setNotice(null)
    try {
      const parsed = AccountSchema.parse(await api.patch('/api/v1/account', { displayName }))
      setAccount(parsed)
      setName(parsed.displayName)
      setNotice({ kind: 'success', key: 'account.profile.saved' })
    } catch (error) {
      setNotice({ kind: 'error', key: errorKeyOf(error) })
    } finally {
      setSaving(false)
    }
  }

  async function requestVerification(): Promise<void> {
    setVerifying(true)
    setNotice(null)
    try {
      await api.post('/api/v1/auth/verification/request')
      setNotice({ kind: 'success', key: 'account.profile.verificationSent' })
    } catch (error) {
      setNotice({ kind: 'error', key: errorKeyOf(error) })
    } finally {
      setVerifying(false)
    }
  }

  return (
    <AccountCard title={t('account.card.profile')}>
      <div className="flex flex-col gap-4">
        {notice !== null && <Notice kind={notice.kind}>{t(notice.key)}</Notice>}
        <Field id="account-display-name" label={t('account.profile.displayName')} error={nameError === '' ? '' : t(nameError)}>
          <Input
            id="account-display-name"
            value={name}
            maxLength={32}
            onChange={(event) => {
              setName(event.target.value)
              setNameError('')
            }}
          />
        </Field>
        <div>
          <Button variant="primary" busy={saving} onClick={() => void save()}>
            {t('account.profile.save')}
          </Button>
        </div>
        <div>
          <p className="mb-1.5 text-sm font-medium text-[color:var(--text)]">{t('account.profile.email')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-[color:var(--text)]">{account.email}</span>
            {account.emailVerified ? (
              <Tag tone="success">{t('account.profile.verified')}</Tag>
            ) : (
              <Tag>{t('account.profile.unverified')}</Tag>
            )}
            {!account.emailVerified && config.mailConfigured && (
              <Button variant="text" busy={verifying} onClick={() => void requestVerification()}>
                {t('account.profile.verifyEmail')}
              </Button>
            )}
          </div>
        </div>
      </div>
    </AccountCard>
  )
}
