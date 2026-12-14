/*
 * Shared account store (specs/web R134/R135, card R10.24): concurrent first
 * subscribers fire exactly one `GET /api/v1/account` (module-level in-flight
 * dedup), an `account.updated` frame lands through `AccountStateSync`, and a
 * failed load parks the store on `failed` until a reload. No JSX here — the
 * harness components are built with createElement.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createElement, useEffect } from 'react'
import type { AccountState } from '@infinia/v2-protocol'

import { ApiProvider } from '../chat/session/api.js'
import { createFakeApi, createEventPump, jsonResponse, type FetchHandler } from '../test/chatHarness.js'
import { ensureAccountState, reloadAccountState, useAccountState, useAccountStore } from './accountStore.js'
import { AccountStateSync } from '../settings/account/AccountStateSync.js'

beforeEach(() => {
  useAccountStore.setState({ status: 'loading', state: null })
})

afterEach(cleanup)

const SIGNED_OUT: AccountState = {
  state: 'signed-out',
  account: null,
  authorizing: null,
  lastErrorCode: null,
}

const SIGNED_IN: AccountState = {
  state: 'signed-in',
  account: {
    id: 'acc_0123456789ab',
    email: 'a@b.co',
    displayName: '阿明',
    avatarUrl: null,
    emailVerified: true,
    isPublisher: false,
    createdAt: '2026-12-01T08:00:00.000Z',
  },
  authorizing: null,
  lastErrorCode: null,
}

/** A consumer that reports the store view through the given recorder. */
function consumerOf(seen: Array<{ status: string; state: AccountState | null }>) {
  return function Consumer(): ReturnType<typeof createElement> {
    const view = useAccountState()
    seen.push({ status: view.status, state: view.state })
    return createElement('div')
  }
}

describe('accountStore (card R10.24)', () => {
  it('fires exactly one GET /api/v1/account for concurrent reload calls (module dedup)', async () => {
    const { api, requests } = createFakeApi(() => jsonResponse(200, SIGNED_OUT))
    ensureAccountState(api)
    ensureAccountState(api)
    ensureAccountState(api)
    await waitFor(() => {
      expect(useAccountStore.getState().status).toBe('ready')
    })
    expect(requests.filter((request) => request.url.pathname === '/api/v1/account')).toHaveLength(1)
  })

  it('an explicit reload supersedes a pending attempt and fires a fresh GET', async () => {
    let held: (() => void) | null = null
    const { api, requests } = createFakeApi((request) => {
      if (request.url.pathname === '/api/v1/account' && held !== null) {
        // Hold the first attempt; the reload must not wait for it.
        return new Promise<Response>((resolve) => {
          held = () => resolve(jsonResponse(200, SIGNED_OUT))
        })
      }
      return jsonResponse(200, SIGNED_IN)
    })
    ensureAccountState(api)
    reloadAccountState(api)
    await waitFor(() => {
      expect(useAccountStore.getState().state).toEqual(SIGNED_IN)
    })
    expect(requests.filter((request) => request.url.pathname === '/api/v1/account')).toHaveLength(2)
  })

  it('fires exactly one GET /api/v1/account when two components subscribe together', async () => {
    const seen: Array<{ status: string; state: AccountState | null }> = []
    const { api, requests } = createFakeApi(() => jsonResponse(200, SIGNED_IN))
    const Consumer = consumerOf(seen)
    render(
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(ApiProvider, {
          api,
          children: [createElement(Consumer, { key: 'a' }), createElement(Consumer, { key: 'b' })],
        }),
      ),
    )
    await waitFor(() => {
      expect(useAccountStore.getState().status).toBe('ready')
    })
    expect(requests.filter((request) => request.url.pathname === '/api/v1/account')).toHaveLength(1)
    expect(useAccountStore.getState().state).toEqual(SIGNED_IN)
    expect(seen.some((view) => view.state !== null && view.state.state === 'signed-in')).toBe(true)
  })

  it('updates the shared state when an account.updated frame arrives through the sync', async () => {
    const pump = createEventPump()
    const { api, requests } = createFakeApi(() => jsonResponse(200, SIGNED_OUT))
    render(
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(ApiProvider, {
          api,
          children: createElement(AccountStateSync, { connect: pump.connect }),
        }),
      ),
    )
    pump.emit({
      seq: 1,
      ts: '2026-12-12T10:00:00.000Z',
      sessionId: '',
      turnId: null,
      type: 'account.updated',
      payload: SIGNED_IN,
    })
    await waitFor(() => {
      expect(useAccountStore.getState().state).toEqual(SIGNED_IN)
    })
    // The sync itself never hits the account route: it rides the fake pump.
    expect(requests.filter((request) => request.url.pathname === '/api/v1/account')).toHaveLength(0)
  })

  it('parks on failed with a null state when the GET fails', async () => {
    const handler: FetchHandler = (request) => {
      if (request.method === 'GET' && request.url.pathname === '/api/v1/account') {
        return jsonResponse(500, { error: { code: 'UPSTREAM_STORE_FAILED', message: 'down' } })
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
    }
    const { api } = createFakeApi(handler)
    reloadAccountState(api)
    await waitFor(() => {
      expect(useAccountStore.getState().status).toBe('failed')
    })
    expect(useAccountStore.getState().state).toBeNull()
  })
})
