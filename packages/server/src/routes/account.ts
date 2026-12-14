import type { AccountService } from '@infinia/v2-agent'
import type { AccountState } from '@infinia/v2-protocol'
import type { FastifyInstance } from 'fastify'

import { ApiError } from '../errors.js'

/**
 * Local account routes (specs/account S-24 接口表「本地宿主」, card R10.17):
 * the three-state resource behind the host's bearer auth. `GET /account`
 * reconciles first so the renderer reads a state whose profile refresh has
 * already been attempted (R16: concurrent runs merge and failures never
 * throw). `AccountError`s are rethrown as the host's `ApiError` — the code
 * maps onto the status inside the envelope handler (`ACCOUNT_CONFLICT` → 409,
 * `UNPROCESSABLE_CLOUD_UNCONFIGURED` → 422). Bodies never carry tokens (R17):
 * `AccountState` has no token field and none is added here.
 */

/** What the account domain needs from the service (S-24 本地宿主 table). */
export interface AccountRouteDeps {
  /** GET /account calls it first (merged, failure-swallowing), then reads. */
  account: Pick<AccountService, 'state' | 'signIn' | 'cancelSignIn' | 'signOut' | 'reconcile'>
}

/**
 * Rethrows a coded domain error (`AccountError`) as the host's `ApiError`
 * with the code untouched; anything without a string `code` passes unchanged
 * so unexpected failures keep the host's own INTERNAL handling.
 */
function rethrowCoded(error: unknown): unknown {
  if (error instanceof ApiError) return error
  const code = (error as { code?: unknown }).code
  if (typeof code !== 'string' || code === '') return error
  const message =
    error instanceof Error && error.message !== '' ? error.message : `account request failed: ${code}`
  return new ApiError({ code, message })
}

/** Runs a service call, translating coded domain errors into `ApiError`s. */
async function translated<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    throw rethrowCoded(error)
  }
}

export function registerAccountRoutes(app: FastifyInstance, deps: AccountRouteDeps): void {
  // GET /api/v1/account — reconcile merges with any in-flight run and never
  // throws (R16/E20), then the current state answers 200.
  app.get('/api/v1/account', async () => {
    await translated(() => deps.account.reconcile())
    return deps.account.state()
  })

  // POST /api/v1/account/sign-in — 202 with the `authorizing` state carrying
  // the authorize URL; already signed in / authorizing → 409 ACCOUNT_CONFLICT
  // (E17), an unconfigured cloud origin → 422 (R15).
  app.post('/api/v1/account/sign-in', async (_request, reply) => {
    const state: AccountState = await translated(() => deps.account.signIn())
    return reply.code(202).send(state)
  })

  // POST /api/v1/account/sign-in/cancel — 200; outside `authorizing` the
  // service is a no-op returning the unchanged state (S-24 状态机).
  app.post('/api/v1/account/sign-in/cancel', async () => translated(() => deps.account.cancelSignIn()))

  // POST /api/v1/account/sign-out — 200 `signed-out`; the best-effort revoke
  // inside the service never fails the route (S-24 状态机).
  app.post('/api/v1/account/sign-out', async () => translated(() => deps.account.signOut()))
}
