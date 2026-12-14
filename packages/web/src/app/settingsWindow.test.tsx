/*
 * Settings window scroll contract (card U18, specs/web/SPEC.md R110, as
 * revised by card R9.4 / R128 ②): the settings window is exactly the
 * viewport height — the shell root pins the height (app-vh) and clips
 * overflow so the DOCUMENT can never scroll; the title bar and the nav
 * column keep their rows (shrink-0) and the nav carries the 0.5px hairline
 * divider against the content. The detail area (settings-detail) is a plain
 * layout box — each section's content column (`settings-column`) is the
 * scroll container (E227 修订). The pre-U18 shell used min-h-screen, which
 * let the page grow past the viewport and scrolled the whole window as one
 * — every assertion below failed there.
 *
 * The layout classes are asserted as strings (no CSS loads in jsdom — the
 * established pattern of SettingsPage.test.tsx / TitleBand.test.tsx).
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
import { SettingsPage } from '../settings/SettingsPage.js'
import { SettingsWindowShell } from './settingsWindow.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

async function renderSettingsWindow(): Promise<void> {
  const rootRoute = createRootRoute({
    component: () => (
      <div>
        <Outlet />
      </div>
    ),
  })
  const settingsWindowLayout = createRoute({
    getParentRoute: () => rootRoute,
    id: 'settings-window',
    component: SettingsWindowShell,
  })
  const settingsRoute = createRoute({
    getParentRoute: () => settingsWindowLayout,
    path: '/settings/$section',
    component: SettingsPage,
  })
  settingsWindowLayout.addChildren([settingsRoute])
  rootRoute.addChildren([settingsWindowLayout])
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
}

describe('Settings window scroll contract (card U18, R110)', () => {
  it('pins the shell to the viewport height and never grows the document (E216)', async () => {
    await renderSettingsWindow()
    const shell = document.querySelector('.app-shell')
    expect(shell).not.toBeNull()
    // The fixed-height + clip contract — the old root carried min-h-screen
    // (page grows with content → the whole window scrolls as one). Card U19
    // (R119) swaps h-dvh for the zoom-compensated app-vh height: plain dvh
    // resolves unzoomed under the browser CSS-zoom fallback, which made the
    // whole-window scroll reproduce at non-default zoom (the U18 known
    // limitation). app-vh == 100dvh while --app-zoom is 1.
    expect(shell?.className).toContain('app-vh')
    expect(shell?.className).toContain('overflow-hidden')
    expect(shell?.className).not.toContain('min-h-screen')
    expect(shell?.className).not.toContain('h-dvh')
  })

  it('keeps the title bar and nav column fixed and the section column as the scroller (E216, E227 修订)', async () => {
    await renderSettingsWindow()
    const titlebar = document.querySelector('[data-part="settings-titlebar"]')
    const nav = document.querySelector('[data-part="settings-nav"]')
    const navList = document.querySelector('[data-part="settings-nav-list"]')
    const detail = document.querySelector('[data-part="settings-detail"]')
    const page = document.querySelector('[data-page="settings"]')
    // Title bar row never scrolls away.
    expect(titlebar?.className).toContain('shrink-0')
    // Nav column keeps its row and carries the 0.5px hairline to the
    // content (R126 ⑤/E243); its own list scrolls when the entries overflow.
    expect(nav?.className).toContain('shrink-0')
    expect(nav?.className).toContain('border-r-[0.5px]')
    expect(navList?.className).toContain('overflow-y-auto')
    // R128 ② (E227 修订, card R9.4): the detail area is a plain layout box;
    // the single-column section's content column is the scroll container.
    expect(detail?.className).not.toContain('overflow-auto')
    expect(detail?.className).not.toContain('overflow-y-auto')
    expect(page?.className).toContain('flex-1')
    expect(page?.className).toContain('min-h-0')
    // No other settings region claims page-level scrolling.
    expect(page?.className).not.toContain('overflow-auto')
    expect(page?.className).not.toContain('overflow-y-auto')
    expect(nav?.className).not.toContain('overflow-auto')
    expect(titlebar?.className).not.toContain('overflow-auto')
    const column = document.querySelector('[data-part="settings-column"]')
    expect(column).not.toBeNull()
    expect(column?.className).toContain('overflow-y-auto')
    expect(document.querySelectorAll('[data-part="settings-column"]')).toHaveLength(1)
  })
})
