/*
 * 个人信息 settings page (specs/web R134 / E252, card R10.24; supersedes the
 * U1 placeholder): two cards on the shared form column — 「账号」 (the
 * account state's three phases, R134) and 「云服务」 (the one store config,
 * specs/store R1). One `GET /api/v1/account` feeds both avatar surfaces and
 * this page through the shared store; the global-stream tap at the page's
 * root redraws on `account.updated` without a user refresh. The page renders
 * no in-section heading (R101) — the nav says where you are.
 */
import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'

import { ContentColumn } from '../../app/ContentColumn.js'
import { useOptionalApi } from '../../chat/session/api.js'
import { useAccountState } from '../../state/accountStore.js'
import { AccountCard } from '../account/AccountCard.js'
import { CloudServiceCard } from '../account/CloudServiceCard.js'
import { AccountStateSync, type AccountStateSyncProps } from '../account/AccountStateSync.js'

export interface ProfilePageProps {
  /** Overrides the global stream's transport (tests inject a fake pump). */
  connect?: AccountStateSyncProps['connect']
}

export function ProfilePage({ connect }: ProfilePageProps): ReactNode {
  const api = useOptionalApi()
  const { status, state } = useAccountState()
  // The one configuration account and store share (specs/store R1); the
  // account card only needs its `url` (account-center link), the cloud card
  // the whole object.
  const configQuery = useQuery({
    queryKey: ['store', 'config'],
    queryFn: () => {
      if (api === null) throw new Error('ProfilePage: no Api for the store config')
      return api.store.getConfig()
    },
    enabled: api !== null,
  })

  return (
    <ContentColumn data-part="settings-column" data-page="settings-profile" width="form" gap="cards">
      {/* This window's tap for `account.updated`; the avatar surfaces run
          their own in the main window's renderer. */}
      <AccountStateSync connect={connect} />
      <AccountCard status={status} state={state} cloudUrl={configQuery.data?.url ?? ''} />
      <CloudServiceCard config={configQuery.data ?? null} />
    </ContentColumn>
  )
}
