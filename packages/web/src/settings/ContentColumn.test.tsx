/*
 * Settings window frame, nav column and per-section content columns
 * (specs/web/SPEC.md R126 ⑤ + R128 ①②, E243 + E246): the settings window
 * shares the main window's rounded-panel frame — sidebar-coloured shell, a
 * 44px title row (--tabbar-h), then an inset area (left/right/bottom
 * --shell-inset) holding the rounded settings-panel with the nav column and
 * the detail area inside it. The detail area is a plain layout box: every
 * section's body is a ContentColumn (`settings-column`) that owns the
 * scrolling, the padding layer and the centred column (768px, 1024px for
 * the wide sections). The nav metrics (R128 ①): 40px header row, 14px
 * medium heading, 32px body-coloured items with the muted hover/active
 * ground, transparent group dividers.
 *
 * The window mounts through the memory-history router exactly like
 * settingsWindow.test.tsx; classes are asserted as token lists because
 * jsdom loads no CSS.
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
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { DialogHost, ToastHost } from '@infinia/v2-ui'

import { initI18n } from '../i18n/index.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import { SettingsPage } from './SettingsPage.js'
import { SettingsWindowShell } from '../app/settingsWindow.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

async function renderSettingsAt(section: string): Promise<void> {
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
    history: createMemoryHistory({ initialEntries: [`/settings/${section}`] }),
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          {/* Sections like 权限 read the platform seam — the browser
              registry default the provider falls back to is enough. */}
          <PlatformProvider platform={undefined}>
            <RouterProvider router={router} />
          </PlatformProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
  await screen.findByRole('navigation', { name: '设置' })
}

const tokensOf = (selector: string): string[] => {
  const element = document.querySelector(selector)
  if (element === null) throw new Error(`no element for ${selector}`)
  return (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)
}

const hasToken = (tokens: string[], token: string): boolean => tokens.includes(token)

describe('Settings window frame (R126 ⑤, E243)', () => {
  it('renders the sidebar shell, the 44px title row and the rounded panel over the inset', async () => {
    await renderSettingsAt('general')
    // The shell shows the sidebar ground; the panel above it is the page.
    const shell = tokensOf('.app-shell')
    expect(hasToken(shell, 'bg-[color:var(--sidebar)]')).toBe(true)
    // The title row is the window's first row: 44px (--tabbar-h), no bottom
    // rule, no own background — the panel below it carries the surface.
    const titlebar = tokensOf('[data-part="settings-titlebar"]')
    expect(hasToken(titlebar, 'h-[var(--tabbar-h)]')).toBe(true)
    expect(hasToken(titlebar, 'border-b')).toBe(false)
    expect(hasToken(titlebar, 'bg-[color:var(--bg)]')).toBe(false)
    // The inset keeps --shell-inset on the left, right and bottom (no rail
    // in this window) and wraps the rounded panel.
    const inset = tokensOf('[data-part="settings-inset"]')
    expect(hasToken(inset, 'pl-[var(--shell-inset)]')).toBe(true)
    expect(hasToken(inset, 'pr-[var(--shell-inset)]')).toBe(true)
    expect(hasToken(inset, 'pb-[var(--shell-inset)]')).toBe(true)
    const panel = document.querySelector('[data-part="settings-inset"] > [data-part="settings-panel"]')
    expect(panel).not.toBeNull()
    const panelTokens = tokensOf('[data-part="settings-panel"]')
    for (const token of ['rounded-[12px]', 'border-[0.5px]', 'overflow-hidden']) {
      expect(hasToken(panelTokens, token), token).toBe(true)
    }
    // Nav column and detail area live in the panel, side by side.
    const nav = document.querySelector('[data-part="settings-panel"] > [data-part="settings-nav"]')
    expect(nav).not.toBeNull()
    const detail = document.querySelector('[data-part="settings-panel"] > [data-part="settings-detail"]')
    expect(detail).not.toBeNull()
    expect(nav!.nextElementSibling?.getAttribute('data-part')).toBe('settings-detail')
    // The nav hairline against the detail is 0.5px.
    expect(hasToken(tokensOf('[data-part="settings-nav"]'), 'border-r-[0.5px]')).toBe(true)
    // The detail area is a plain layout box — no padding, no own scrolling
    // (R128 ② supersedes R121's p-6 and R110's single detail scroller).
    const detailTokens = tokensOf('[data-part="settings-detail"]')
    for (const token of detailTokens) {
      expect(/^p(?:x|y)?-/.test(token), token).toBe(false)
    }
    expect(hasToken(detailTokens, 'overflow-auto')).toBe(false)
  })
})

describe('Settings nav metrics (R128 ①, E246)', () => {
  it('gives the header a 40px row and a 14px medium heading', async () => {
    await renderSettingsAt('general')
    const header = tokensOf('[data-part="settings-nav-header"]')
    expect(hasToken(header, 'h-10')).toBe(true)
    expect(hasToken(header, 'mt-2.5')).toBe(false)
    const heading = tokensOf('[data-part="settings-nav-header"] h1')
    expect(hasToken(heading, 'text-[length:var(--fs-14)]')).toBe(true)
    expect(hasToken(heading, 'font-medium')).toBe(true)
    expect(hasToken(heading, 'text-[length:var(--fs-15)]')).toBe(false)
  })

  it('pads the list top and keeps the side/bottom padding', async () => {
    await renderSettingsAt('general')
    const list = tokensOf('[data-part="settings-nav-list"]')
    for (const token of ['px-2.5', 'pt-2', 'pb-2.5']) {
      expect(hasToken(list, token), token).toBe(true)
    }
  })

  it('paints items with the body colour and the muted hover/active ground', async () => {
    await renderSettingsAt('general')
    const items = [...document.querySelectorAll('[data-part="settings-nav-item"]')]
    expect(items.length).toBeGreaterThan(0)
    const active = items.find((item) => item.getAttribute('data-section') === 'general')
    expect(active).not.toBeNull()
    // Active: muted ground + medium weight (was the hover ground).
    const activeTokens = (active!.getAttribute('class') ?? '').split(/\s+/)
    expect(hasToken(activeTokens, 'bg-[color:var(--bg-muted)]')).toBe(true)
    expect(hasToken(activeTokens, 'font-medium')).toBe(true)
    expect(hasToken(activeTokens, 'bg-[color:var(--bg-hover)]')).toBe(false)
    // Idle: body colour text (was the secondary tone) over the muted hover.
    for (const item of items.filter((candidate) => candidate !== active)) {
      const idleTokens = (item.getAttribute('class') ?? '').split(/\s+/)
      expect(hasToken(idleTokens, 'text-[color:var(--text)]')).toBe(true)
      expect(hasToken(idleTokens, 'hover:bg-[color:var(--bg-muted)]')).toBe(true)
      expect(hasToken(idleTokens, 'text-[color:var(--text-2)]')).toBe(false)
    }
  })

  it('keeps the group divider element but makes the line transparent', async () => {
    await renderSettingsAt('general')
    const dividers = [...document.querySelectorAll('[data-part="settings-nav-divider"]')]
    expect(dividers.length).toBeGreaterThan(0)
    for (const divider of dividers) {
      expect(hasToken((divider.getAttribute('class') ?? '').split(/\s+/), 'bg-transparent')).toBe(true)
      expect(hasToken((divider.getAttribute('class') ?? '').split(/\s+/), 'bg-[color:var(--border)]')).toBe(false)
    }
  })

  it('renders the expanded search row at the same 40px header height', async () => {
    await renderSettingsAt('general')
    fireEvent.click(screen.getByRole('button', { name: '搜索设置' }))
    const row = tokensOf('[data-part="settings-search"]')
    for (const token of ['flex', 'h-10', 'shrink-0', 'items-center', 'px-2.5']) {
      expect(hasToken(row, token), token).toBe(true)
    }
    expect(hasToken(row, 'mt-2.5')).toBe(false)
    // The field itself keeps its 32px height.
    expect(hasToken(tokensOf('[data-part="settings-search-input"]'), 'h-8')).toBe(true)
  })
})

describe('Section content columns (R128 ②, E246)', () => {
  it('renders /settings/general as one centred 768px card column spaced 28px', async () => {
    await renderSettingsAt('general')
    const columns = document.querySelectorAll('[data-part="settings-column"]')
    expect(columns).toHaveLength(1)
    const root = tokensOf('[data-part="settings-column"]')
    expect(hasToken(root, '@container')).toBe(true)
    expect(hasToken(root, 'overflow-y-auto')).toBe(true)
    const pad = tokensOf('[data-part="settings-column"] > div')
    for (const token of ['px-4', 'py-5', '@2xl:px-8', '@2xl:py-7']) {
      expect(hasToken(pad, token), token).toBe(true)
    }
    const column = tokensOf('[data-part="settings-column"] > div > div')
    expect(hasToken(column, 'mx-auto')).toBe(true)
    expect(hasToken(column, 'max-w-3xl')).toBe(true)
    expect(hasToken(column, 'max-w-5xl')).toBe(false)
    // Card pages space their cards 28px apart (was 32px).
    expect(hasToken(column, 'gap-7')).toBe(true)
  })

  it.each(['mcp', 'shortcuts'])('widens the /settings/%s column to 1024px', async (section) => {
    await renderSettingsAt(section)
    const column = tokensOf('[data-part="settings-column"] > div > div')
    expect(hasToken(column, 'max-w-5xl')).toBe(true)
    expect(hasToken(column, 'max-w-3xl')).toBe(false)
  })

  it.each(['updates', 'voice', 'permissions', 'webSearch'])(
    'renders /settings/%s with exactly one content column',
    async (section) => {
      await renderSettingsAt(section)
      expect(document.querySelectorAll('[data-part="settings-column"]')).toHaveLength(1)
    },
  )

  it("makes the providers list column the detail area's first child, tight against the nav", async () => {
    await renderSettingsAt('providers')
    // E246: the list column reads as the detail area's first box — the page
    // root between them is a bare flex row (no padding layer of its own).
    const pageRoot = document.querySelector('[data-part="settings-detail"] > [data-page="settings-providers"]')
    expect(pageRoot).not.toBeNull()
    const listColumn = pageRoot!.firstElementChild
    expect(listColumn?.getAttribute('class') ?? '').toContain('w-[250px]')
    expect(listColumn?.getAttribute('class') ?? '').toContain('border-r-[0.5px]')
    expect(listColumn?.getAttribute('class') ?? '').not.toContain('pr-5')
    // No padding wrapper between nav hairline and list column: the page root
    // is a plain flex row.
    const pageTokens = (pageRoot!.getAttribute('class') ?? '').split(/\s+/)
    for (const token of pageTokens) {
      expect(/^p(?:l|r|t|b|x|y)?-/.test(token), token).toBe(false)
    }
    // The detail pane is a settings content column.
    expect(pageRoot!.querySelector('[data-part="settings-column"]')).not.toBeNull()
  })
})
