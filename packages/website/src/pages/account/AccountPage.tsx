import { useEffect } from 'react'

import { useI18n } from '../../i18n/index.js'
import { navigate, useDocumentTitle } from '../../lib/router.js'
import { useSite } from '../../lib/site.js'
import { AccountInfoCard } from './AccountInfoCard.js'
import { DeveloperCard } from './DeveloperCard.js'
import { DevicesCard } from './DevicesCard.js'
import { PasswordCard } from './PasswordCard.js'
import { ProfileCard } from './ProfileCard.js'

/**
 * The account center (specs/website R20): five cards — profile, devices and
 * the developer console in the wide left column, the account summary and
 * the password change in the narrow right one. Behind the portal session:
 * a signed-out visitor is sent to the sign-in form with a `return_to`
 * before any card of this page shows.
 */
export default function AccountPage() {
  const { t } = useI18n()
  const { account } = useSite()
  useDocumentTitle(t('page.title.account'))

  useEffect(() => {
    if (account === null) {
      navigate('/auth/sign-in?return_to=' + encodeURIComponent('/account'), { replace: true })
    }
  }, [account])

  if (account === null) return <div className="pt-[72px]" />

  return (
    <div className="pt-[72px]">
      <div className="site-container py-12">
        <div className="grid items-start gap-6 lg:grid-cols-[2fr_1fr]">
          <div className="flex min-w-0 flex-col gap-4">
            <ProfileCard />
            <DevicesCard />
            <DeveloperCard />
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            <AccountInfoCard />
            <PasswordCard />
          </div>
        </div>
      </div>
    </div>
  )
}
