/*
 * Global-stream tap for the account state (specs/web R134/R135, card
 * R10.24): folds `account.updated` frames (specs/account §事件, payload =
 * the whole `AccountState`) into the shared store, so the profile page
 * redraws without a user refresh (E252) and the avatar surfaces keep up.
 * Mounted once next to the avatar and once at the profile page's root —
 * one per renderer window; extra mounts in the same renderer are harmless.
 * Renders nothing. Without an Api provider (bare previews/tests) nothing
 * subscribes: the store has no initial state to reconcile against anyway.
 * Tests inject a fake pump through `connect` (see chatHarness's
 * createEventPump).
 */
import type { ReactNode } from 'react'
import { useCallback } from 'react'
import type { Event } from '@infinia/v2-client'

import { useOptionalApi } from '../../chat/session/api.js'
import { setAccountState } from '../../state/accountStore.js'
import { useGlobalEvents } from '../../chat/session/globalEvents.js'
import type { EventStreamConnect } from '../../chat/session/stream.js'

export interface AccountStateSyncProps {
  /** Overrides the SSE transport (tests inject a fake pump). */
  connect?: EventStreamConnect | undefined
}

function AccountStateSyncInner({ connect }: AccountStateSyncProps): ReactNode {
  const onEvent = useCallback((event: Event) => {
    if (event.type === 'account.updated') setAccountState(event.payload)
  }, [])
  useGlobalEvents(onEvent, { connect })
  return null
}

export function AccountStateSync({
  connect,
}: AccountStateSyncProps): ReactNode {
  const api = useOptionalApi()
  if (api === null) return null
  return <AccountStateSyncInner connect={connect} />
}
