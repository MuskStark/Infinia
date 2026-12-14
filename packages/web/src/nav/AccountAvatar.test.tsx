/*
 * Shared rail avatar (specs/web R135 / E253, card R10.24): the trigger is a
 * link to /settings/profile carrying the rail entry's shape, aria-label and
 * the 24px dot (the signed-in initial inside, aria-hidden); hover or focus
 * opens the account card (`data-part="account-card"`, R135's classes) with
 * the identity row and the action rows. Radix's hover/focus open sequence is
 * flaky under jsdom events, so every case renders the card through the
 * controlled `hoverCardOpen` prop — the production path is the real
 * HoverCard bound to the trigger's pointerenter and focus.
 */
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { AccountState } from '@infinia/v2-protocol'

import { ApiProvider } from '../chat/session/api.js'
import { initI18n } from '../i18n/index.js'
import { createEventPump, createFakeApi, jsonResponse, type FetchHandler } from '../test/chatHarness.js'
import { useAccountStore } from '../state/accountStore.js'
import { ACCOUNT_CARD_CLASS, AccountAvatar } from './AccountAvatar.js'
import { AVATAR_DOT_CLASS } from './avatar.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
  useAccountStore.setState({ status: 'loading', state: null })
})

const SIGNED_OUT: AccountState = {
  state: 'signed-out',
  account: null,
  authorizing: null,
  lastErrorCode: null,
}

const AMING: AccountState = {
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

interface AvatarHarnessOptions {
  dataPart?: 'rail-top-avatar' | 'rail-avatar'
  hoverCardOpen?: boolean
  onHoverCardOpenChange?: (open: boolean) => void
  handler?: FetchHandler
}

interface AvatarHarness {
  history: ReturnType<typeof createMemoryHistory>
  requests: ReturnType<typeof createFakeApi>['requests']
  pump: ReturnType<typeof createEventPump>
}

/** Renders the avatar as the home route's content under a router that also
    knows /settings/$section (the trigger link resolves against it). The
    account store is seeded ready, so mounting fires no GET. */
async function renderAvatar(seeded: AccountState, options: AvatarHarnessOptions = {}): Promise<AvatarHarness> {
  const { api, requests } = createFakeApi(options.handler ?? (() => jsonResponse(200, seeded)))
  const pump = createEventPump()
  const dataPart = options.dataPart ?? 'rail-top-avatar'
  const rootRoute = createRootRoute()
  const homeRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    component: () => (
      <AccountAvatar
        dataPart={dataPart}
        hoverCardOpen={options.hoverCardOpen}
        onHoverCardOpenChange={options.onHoverCardOpenChange}
        connect={pump.connect}
      />
    ),
  })
  const settingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/settings/$section',
    component: () => <p>设置页</p>,
  })
  rootRoute.addChildren([homeRoute, settingsRoute])
  const history = createMemoryHistory({ initialEntries: ['/'] })
  const router = createRouter({ routeTree: rootRoute, history })
  // Seed before the mount: the store hook then sees a ready store and fires
  // no GET (the module store is what the component reads).
  useAccountStore.setState({ status: 'ready', state: seeded })
  render(
    <ApiProvider api={api}>
      <RouterProvider router={router} />
    </ApiProvider>,
  )
  // The router mounts asynchronously: wait for the trigger link before any
  // assertion or interaction.
  await screen.findByRole('link', { name: '用户头像' })
  return { history, requests, pump }
}

describe('AccountAvatar (card R10.24, E253)', () => {
  it('opens the account card with 登录 Infinia 账号 and 账号设置 when signed out', async () => {
    await renderAvatar(SIGNED_OUT, { hoverCardOpen: true })
    const card = document.querySelector('[data-part="account-card"]')
    expect(card).not.toBeNull()
    // R135's classes ride on the HoverCardContent primitive (its transform
    // origin / animation classes survive the merge).
    expect(card?.className).toContain(ACCOUNT_CARD_CLASS)
    expect(screen.getByRole('button', { name: '登录 Infinia 账号' })).toBeTruthy()
    expect(screen.getByText('账号设置')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '退出登录' })).toBeNull()
    // The identity row keeps the signed-out status line.
    expect(screen.getAllByText('未登录').length).toBeGreaterThan(0)
  })

  it('shows the display name, the email and 退出登录 when signed in (阿明)', async () => {
    await renderAvatar(AMING, { hoverCardOpen: true })
    expect(screen.getByText('阿明')).toBeTruthy()
    expect(screen.getByText('a@b.co')).toBeTruthy()
    expect(screen.getByRole('button', { name: '退出登录' })).toBeTruthy()
    expect(screen.getByText('账号设置')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '登录 Infinia 账号' })).toBeNull()
  })

  it('draws the signed-in initial inside the dot, aria-hidden, under the avatar label', async () => {
    await renderAvatar(AMING)
    const trigger = document.querySelector('[data-part="rail-top-avatar"]')
    expect(trigger).not.toBeNull()
    expect(trigger?.getAttribute('aria-label')).toBe('用户头像')
    expect(trigger?.getAttribute('title')).toBe('用户头像')
    // The dot keeps the shared 24px class and carries only the aria-hidden letter.
    const dot = trigger?.firstElementChild
    expect(dot?.className).toContain(AVATAR_DOT_CLASS)
    expect(dot?.getAttribute('aria-hidden')).toBe('true')
    expect(dot?.textContent).toBe('阿')
    const letter = dot?.firstElementChild
    expect(letter?.getAttribute('aria-hidden')).toBe('true')
    // Signed out instead: the dot stays empty.
    cleanup()
    await renderAvatar(SIGNED_OUT)
    const signedOutDot = document.querySelector('[data-part="rail-top-avatar"]')?.firstElementChild
    expect(signedOutDot?.className).toContain(AVATAR_DOT_CLASS)
    expect(signedOutDot?.textContent).toBe('')
  })

  it('navigates to /settings/profile when the avatar is clicked', async () => {
    const { history } = await renderAvatar(SIGNED_OUT)
    fireEvent.click(screen.getByRole('link', { name: '用户头像' }))
    await waitFor(() => {
      expect(history.location.pathname).toBe('/settings/profile')
    })
  })

  it('signs in from the card through the account SDK and closes the card', async () => {
    const onOpenChange = vi.fn()
    const AUTHORIZING: AccountState = {
      state: 'authorizing',
      account: null,
      authorizing: { authorizeUrl: 'https://cloud.example/authorize?state=x', startedAt: '2026-12-12T10:00:00.000Z' },
      lastErrorCode: null,
    }
    const { requests } = await renderAvatar(SIGNED_OUT, {
      hoverCardOpen: true,
      onHoverCardOpenChange: onOpenChange,
      handler: (request) => {
        if (request.method === 'POST' && request.url.pathname === '/api/v1/account/sign-in') {
          return jsonResponse(202, AUTHORIZING)
        }
        return jsonResponse(200, SIGNED_OUT)
      },
    })
    fireEvent.click(screen.getByRole('button', { name: '登录 Infinia 账号' }))
    await waitFor(() => {
      expect(requests.some((r) => r.method === 'POST' && r.url.pathname === '/api/v1/account/sign-in')).toBe(true)
    })
    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false)
    })
    // The answer becomes the shared state.
    expect(useAccountStore.getState().state).toEqual(AUTHORIZING)
  })

  it('signs out from the card through the account SDK and closes the card', async () => {
    const onOpenChange = vi.fn()
    const { requests } = await renderAvatar(AMING, {
      hoverCardOpen: true,
      onHoverCardOpenChange: onOpenChange,
      handler: (request) => {
        if (request.method === 'POST' && request.url.pathname === '/api/v1/account/sign-out') {
          return jsonResponse(200, SIGNED_OUT)
        }
        return jsonResponse(200, AMING)
      },
    })
    fireEvent.click(screen.getByRole('button', { name: '退出登录' }))
    await waitFor(() => {
      expect(requests.some((r) => r.method === 'POST' && r.url.pathname === '/api/v1/account/sign-out')).toBe(true)
    })
    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false)
    })
    expect(useAccountStore.getState().state?.state).toBe('signed-out')
  })

  it('the rail footer landing point keeps its marker (R122 ③)', async () => {
    await renderAvatar(SIGNED_OUT)
    expect(document.querySelector('[data-part="rail-top-avatar"]')).not.toBeNull()
    cleanup()
    await renderAvatar(SIGNED_OUT, { dataPart: 'rail-avatar' })
    expect(document.querySelector('[data-part="rail-avatar"]')).not.toBeNull()
    expect(document.querySelector('[data-part="rail-top-avatar"]')).toBeNull()
  })
})
