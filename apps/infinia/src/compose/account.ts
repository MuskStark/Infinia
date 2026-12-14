import { hostname } from 'node:os'
import { join } from 'node:path'

import { AccountService } from '@infinia/v2-agent'
import type { CloudEndpoint, StoreAccountPort } from '@infinia/v2-agent'
import {
  createCloudAccountClient,
  createFileCredentialStore,
  createGuardedHttp,
  createLoopbackListener,
  nodeByteSource,
} from '@infinia/v2-adapters'
import type { CloudAccountClient, CredentialStore, LoopbackListener } from '@infinia/v2-protocol'
import type { AccountState, Clock, Logger } from '@infinia/v2-protocol'
import type { InMemoryEventBus } from '@infinia/v2-server'
import type { StoreConfigSource } from '@infinia/v2-agent'

/**
 * The cloud-account block of the composition root (card R10.19, specs/
 * account S-24): the local three-state machine over the real credential
 * file (AES-GCM under `<dataDir>/account`), the loopback OAuth callback
 * listener and the guarded cloud client. The endpoint is resolved fresh on
 * every use from the shared source configuration, so a change in the store
 * settings takes effect on the next sign-in (R15). `account.updated` frames
 * ride the global event stream.
 */

export interface AccountWiringInput {
  /** The fs root; the credential pair lives under `<dataDir>/account` (R14). */
  dataDir: string
  clock: Clock
  logger: Logger
  /** The global-frame sink for `account.updated`. */
  bus: InMemoryEventBus
  /** The shared account+store source configuration, resolved per use (R15). */
  source: Pick<StoreConfigSource, 'resolve'>
  /** Test overrides; the real implementations come from the adapters. */
  client?: CloudAccountClient | undefined
  loopback?: LoopbackListener | undefined
  credentials?: CredentialStore | undefined
  deviceName?: string | undefined
}

export interface AccountWired {
  /** The local account service behind the /account routes. */
  account: AccountService
  /** R16 boot restore of the saved sign-in; never rejects. */
  init: Promise<AccountState>
}

/**
 * The narrow seam the store install flow consumes (specs/account R22
 * 〔2026-12-13 补 · 付费预留〕): the signed-in account's id, its device access
 * token (refreshed when surely stale) and its own entitlements. Tokens stay
 * inside the agent process — no route body ever carries them (R17).
 */
export function storeAccountPortOf(account: AccountService): StoreAccountPort {
  return {
    accountId: async () => account.state().account?.id ?? null,
    accessToken: () => account.accessToken(),
    entitlements: () => account.entitlements(),
  }
}

export function composeAccount(input: AccountWiringInput): AccountWired {
  // The cloud endpoint is re-read on every use: settings changes apply to
  // the next sign-in without a restart (S-24 R15).
  const cloud = async (): Promise<CloudEndpoint> => {
    const resolved = await input.source.resolve()
    return { url: resolved.url, allowPrivate: resolved.allowPrivate }
  }
  const account = new AccountService({
    cloud,
    client: input.client ?? createCloudAccountClient(cloud, { transport: createGuardedHttp() }),
    credentials: input.credentials ?? createFileCredentialStore(join(input.dataDir, 'account')),
    loopback: input.loopback ?? createLoopbackListener(input.logger),
    random: nodeByteSource(),
    clock: input.clock,
    logger: input.logger,
    deviceName: input.deviceName ?? hostname(),
    publish: (event) => input.bus.publish(event),
  })
  // R16: restore the saved sign-in and probe in the background; a failure
  // (unreadable files) only warns — the app starts signed-out, not down.
  const init = account.init().catch((error: unknown) => {
    input.logger.warn('account boot restore failed; starting signed-out', {
      error: error instanceof Error ? error.message : String(error),
    })
    return account.state()
  })
  return { account, init }
}
