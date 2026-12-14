/*
 * Shared account state (specs/web R134/R135, card R10.24): the one zustand
 * store both avatar surfaces (rail top row / rail footer) and the settings
 * profile page read. The main window's shell and the settings window are
 * two renderer processes, so each keeps its own copy — within one renderer
 * the module-level in-flight promise dedupes the initial
 * `GET /api/v1/account` so two mounted consumers fire exactly one request.
 * Fresh states arrive either as the answer of an action (`sign-in` etc.,
 * each body being the new `AccountState`) or as an `account.updated` frame
 * on the global stream (specs/account §事件), applied through
 * `setAccountState` by `AccountStateSync`.
 */
import { useEffect } from 'react'
import { create } from 'zustand'
import type { Api } from '@infinia/v2-client'
import type { AccountState } from '@infinia/v2-protocol'

import { useOptionalApi } from '../chat/session/api.js'

/** Load phase of the store: initial fetch pending, done, or failed. */
export type AccountStatus = 'loading' | 'ready' | 'failed'

export interface AccountStoreState {
  status: AccountStatus
  /** The last known `AccountState`; null before the first successful load. */
  state: AccountState | null
}

export const useAccountStore = create<AccountStoreState>()(() => ({
  status: 'loading',
  state: null,
}))

/** Applies one fresh `AccountState` (API answer or pushed event payload). */
export function setAccountState(next: AccountState): void {
  useAccountStore.setState({ status: 'ready', state: next })
}

/**
 * The GET /account answer or failure, shared by concurrent first mounts.
 * Attempts carry a generation: an explicit retry supersedes whatever is in
 * flight, so a hung attempt (a fetch that never settles) can never block a
 * retry or poison a later success — late answers of stale generations are
 * dropped.
 */
let inFlight: Promise<void> | null = null
let inFlightGeneration = 0
let generation = 0

async function fetchAccountState(api: Api, attempt: number): Promise<void> {
  try {
    const state = await api.account.get()
    if (attempt === generation) setAccountState(state)
  } catch {
    // The page shows the honest failure line with a retry; the avatar keeps
    // drawing signed-out (its null-state shape).
    if (attempt === generation) useAccountStore.setState({ status: 'failed' })
  }
}

/** Starts one attempt unless a fresh one is already running (module dedup). */
function requestAccountState(api: Api): void {
  if (inFlight !== null && inFlightGeneration === generation) return
  inFlight = fetchAccountState(api, generation).finally(() => {
    if (inFlightGeneration === generation) inFlight = null
  })
  inFlightGeneration = generation
}

/** Mount-time load: deduplicated against any fresh attempt. */
export function ensureAccountState(api: Api): void {
  requestAccountState(api)
}

/** Explicit retry (the failed row's 重试): supersedes the pending attempt. */
export function reloadAccountState(api: Api): void {
  generation += 1
  requestAccountState(api)
}

/** Live consumers of {@link useAccountState}; the first one triggers the load. */
let subscribers = 0

export interface AccountStateView {
  status: AccountStatus
  state: AccountState | null
}

/**
 * The shared account state for one renderer. Mounting the first consumer
 * (re)starts `GET /api/v1/account` — a retry after `failed`, a no-op once
 * `ready`; later consumers only subscribe. Without an Api provider (bare
 * previews) nothing loads and the view stays signed-out shaped
 * (`state === null`).
 */
export function useAccountState(): AccountStateView {
  const api = useOptionalApi()
  const status = useAccountStore((store) => store.status)
  const state = useAccountStore((store) => store.state)

  useEffect(() => {
    if (api === null) return
    subscribers += 1
    if (subscribers === 1 && useAccountStore.getState().status !== 'ready') {
      // A remount after `failed` retries; `loading` dedupes against any
      // fresh attempt (two consumers mounting together fire one GET).
      if (useAccountStore.getState().status === 'failed') reloadAccountState(api)
      else ensureAccountState(api)
    }
    return () => {
      subscribers -= 1
      if (subscribers === 0) {
        // The last consumer left: a pending attempt has no reader left to
        // apply it. Retire it (its stale answer is dropped by generation), so
        // the next mount starts a fresh load instead of swallowing it.
        generation += 1
        inFlight = null
      }
    }
  }, [api])

  return { status, state }
}
