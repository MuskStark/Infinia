import { DeviceListSchema } from '@infinia/v2-protocol'
import { useState } from 'react'

import { Button, Notice, Spinner, Tag } from '../../components/ui.js'
import { useI18n, type Messages } from '../../i18n/index.js'
import { api } from '../../lib/api.js'
import { errorKeyOf } from '../../lib/errors.js'
import { formatDate } from '../../lib/format.js'
import { useRemote } from '../../lib/useRemote.js'
import { AccountCard } from './AccountCard.js'

/**
 * The signed-in devices card (specs/website R20, account S-24 R10): one row
 * per device session with its last use, the "current" marker and a remove
 * action that revokes the session and refreshes the table.
 */
export function DevicesCard() {
  const { t, language } = useI18n()
  const remote = useRemote(async () => DeviceListSchema.parse(await api.get('/api/v1/account/devices')), [])
  const [removingId, setRemovingId] = useState<string | null>(null)
  const [errorKey, setErrorKey] = useState<keyof Messages | null>(null)

  async function remove(id: string): Promise<void> {
    setRemovingId(id)
    setErrorKey(null)
    try {
      await api.delete(`/api/v1/account/devices/${id}`)
      remote.retry()
    } catch (error) {
      setErrorKey(errorKeyOf(error))
    } finally {
      setRemovingId(null)
    }
  }

  return (
    <AccountCard title={t('account.card.devices')}>
      <div className="flex flex-col gap-4">
        {errorKey !== null && <Notice kind="error">{t(errorKey)}</Notice>}
        {remote.status === 'loading' && remote.data === null ? (
          <div className="flex items-center gap-2 text-sm text-[color:var(--text-2)]">
            <Spinner />
            {t('common.loading')}
          </div>
        ) : remote.status === 'failed' && remote.data === null ? (
          <Notice kind="error" action={<Button variant="text" onClick={remote.retry}>{t('account.retry')}</Button>}>
            {t(errorKeyOf(remote.error))}
          </Notice>
        ) : remote.data !== null && remote.data.items.length === 0 ? (
          <p className="text-sm leading-6 text-[color:var(--text-2)]">{t('account.devices.empty')}</p>
        ) : remote.data !== null ? (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[13px] text-[color:var(--text-3)]">
                <th className="py-2 pr-3 font-medium">{t('account.devices.col.name')}</th>
                <th className="py-2 pr-3 font-medium">{t('account.devices.col.lastSeen')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {remote.data.items.map((device) => (
                <tr key={device.id} className="border-t border-[color:var(--border)]">
                  <td className="py-2.5 pr-3">
                    <span className="flex items-center gap-2">
                      <span className="text-[color:var(--text)]">{device.name}</span>
                      {device.current ? <Tag tone="accent">{t('account.devices.current')}</Tag> : null}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 text-[color:var(--text-2)]">{formatDate(device.lastSeenAt, language)}</td>
                  <td className="py-2.5 text-right">
                    <Button variant="textDanger" busy={removingId === device.id} onClick={() => void remove(device.id)}>
                      {t('account.devices.remove')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div>
    </AccountCard>
  )
}
