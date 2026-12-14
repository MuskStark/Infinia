/*
 * 「← 返回」 in the settings title bar (specs/web/SPEC.md R138): settings is a
 * route of the same window, so 返回 goes back to the page the main shell
 * recorded on its last render. Split from SettingsPage.test.tsx, which sits
 * at the 500-line limit.
 */
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { DialogHost, ToastHost } from '@infinia/v2-ui'

import { initI18n } from '../i18n/index.js'
import { SettingsPage } from './SettingsPage.js'

const RETURN_PATH = 'infinia.return-path'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
  sessionStorage.removeItem(RETURN_PATH)
})

async function openSettings() {
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const settingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/settings/$section',
    component: SettingsPage,
  })
  rootRoute.addChildren([settingsRoute])
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ['/settings/general'] }),
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <RouterProvider router={router} />
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
  await screen.findByRole('navigation', { name: '设置' })
  return router
}

describe('settings 返回 (R138)', () => {
  it('returns to the page the main shell recorded before the settings opened', async () => {
    sessionStorage.setItem(RETURN_PATH, '/sessions/s_reading')
    const router = await openSettings()
    fireEvent.click(screen.getByRole('button', { name: '返回' }))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/sessions/s_reading')
    })
  })

  it.each([
    ['no record', null],
    ['an outside URL', 'https://example.com/phish'],
    ['a protocol-relative URL', '//example.com'],
    ['a relative path', 'sessions/s_1'],
  ])('goes home with %s', async (_label, stored) => {
    if (stored !== null) sessionStorage.setItem(RETURN_PATH, stored)
    const router = await openSettings()
    fireEvent.click(screen.getByRole('button', { name: '返回' }))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/')
    })
  })
})
