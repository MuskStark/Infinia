// R148 〔2026-12-13 补 · 代码审查〕 acceptance: the settings window's crash
// fallback keeps the window's top row — the settings title bar (返回, and on
// frameless Windows/Linux desktops the window keys) with its leading inset
// taken from useDesktopChrome() inside the bar — above the error text, and
// it is the window's FIRST row. The fallback mounts here inside a minimal
// router (the wiring `errorComponent: SettingsRouteErrorPage` on the
// settings route is the one-line seam this test exercises indirectly).
import { cleanup, render, screen } from '@testing-library/react'
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from '@tanstack/react-router'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { ReactNode } from 'react'

import { initI18n } from '../i18n/index.js'
import { SettingsRouteErrorPageForTests } from './router.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

function renderErrorPage(): void {
  const rootRoute = createRootRoute({ component: (): ReactNode => <SettingsRouteErrorPageForTests /> })
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ['/settings/general'] }),
  })
  render(<RouterProvider router={router} />)
}

describe('settings route error page (R148)', () => {
  it('renders the settings title bar as the window first row, error text below', async () => {
    renderErrorPage()
    // The crash copy renders (page.error.*).
    expect(await screen.findByText('页面出错了', {}, { timeout: 3000 })).toBeTruthy()
    // The window's top row is the settings title bar with 返回.
    const bar = document.querySelector('[data-part="settings-titlebar"]')
    expect(bar).not.toBeNull()
    expect(screen.getByRole('button', { name: '返回' })).toBeTruthy()
    // First row: the title bar is the root component's first element.
    expect(document.body.firstElementChild?.firstElementChild?.contains(bar as Node)).toBe(true)
    // The error text sits AFTER the bar.
    const heading = screen.getByText('页面出错了')
    expect((bar as Element).compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})
