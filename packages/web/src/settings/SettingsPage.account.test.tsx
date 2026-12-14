/*
 * 个人信息 section through the settings routing (specs/web R134 / E252,
 * card R10.24): a deep link to /settings/profile renders the real two-card
 * page — the placeholder card is gone from the 个人信息 entry. Kept in its
 * own file so the shell suite stays under the 500-line rule; the page's
 * three-state behaviour lives in settings/account/ProfilePage.test.tsx.
 */
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { DialogHost, ToastHost } from '@infinia/v2-ui'

import { initI18n } from '../i18n/index.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import { SettingsPage } from './SettingsPage.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

/** The settings window mounted at one section; no Api — the page degrades
    to the signed-out shape with disabled fields, the shell stays intact. */
async function renderSettingsAt(section: string): Promise<void> {
  const rootRoute = createRootRoute({
    component: () => (
      <div>
        <Outlet />
      </div>
    ),
  })
  const settingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/settings/$section',
    component: SettingsPage,
  })
  rootRoute.addChildren([settingsRoute])
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: [`/settings/${section}`] }),
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <PlatformProvider platform={undefined}>
            <RouterProvider router={router} />
          </PlatformProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
  await screen.findByRole('navigation', { name: '设置' })
}

describe('Settings routing renders the R134 profile page (card R10.24, E252)', () => {
  it('deep-links /settings/profile to the real page — two cards, no placeholder', async () => {
    await renderSettingsAt('profile')
    expect(document.querySelector('[data-page="settings-profile"]')).not.toBeNull()
    // The two R134 cards render (titles from the account segment).
    expect(document.querySelectorAll('[data-part="account-page-card"]')).toHaveLength(2)
    expect(screen.getByText('账号')).toBeTruthy()
    expect(screen.getByText('云服务')).toBeTruthy()
    // The honest placeholder card left this section with card R10.24.
    expect(document.querySelector('[data-part="settings-placeholder-card"]')).toBeNull()
    expect(screen.queryByText('此功能尚未提供')).toBeNull()
  })
})
