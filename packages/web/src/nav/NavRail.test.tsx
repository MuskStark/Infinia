// Card F1.1 acceptance, reshaped by card U13 (specs/web R105, superseding
// R81) and card U14 (R106: no fold handle — the rail has no collapse any
// more): the rail renders the main destinations 工作/Flow/Agent/插件/工具
// (card U21 added 工具, specs/web R124) with the Agent slot disabled, the
// bell rides the bottom group, and the rail is top-aligned — no reserve
// inside it. The avatar is the rail's on every host (R126 ②, card R9.2,
// revising R122 ③): the rail top row (`rail-top`, rendered by RailTop
// OUTSIDE the nav) carries it on browser/Windows/Linux, and the bottom
// group closes with `rail-avatar` on a macOS desktop with a leading reserve
// (card U-A: last, after settings). The current route is marked with
// aria-current, items navigate on keyboard activation. Routers are
// memory-history; localStorage is the test setup's in-memory Storage when
// the runtime lacks one. The F1.6 mount tests cover the bell under a real
// provider stack (badge with unread) and its silent absence without one —
// the bare-shell tests below double as that degradation proof.
import { createMemoryHistory } from '@tanstack/react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, beforeAll } from 'vitest'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import { createAppRouter } from '../app/router.js'
import { ApiProvider } from '../chat/session/api.js'
import { initI18n } from '../i18n/index.js'
import { createFakeApi, jsonResponse, type FetchHandler } from '../test/chatHarness.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import { createFakePlatform } from '../test/fakePlatform.js'
import { installWindowControlsOverlay } from '../test/windowControlsOverlay.js'
import { NavRail } from './NavRail.js'
import { useThemeStore } from '../state/theme.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

beforeEach(() => {
  localStorage.clear()
})

/** Mounts the router at `path` and waits for the rail to appear.
 *  A bare query client rides along: the shell's tab bar resolves session
 *  tab titles through react-query (disabled without an Api provider). */
async function renderRailAt(path: string): Promise<ReturnType<typeof createMemoryHistory>> {
  const history = createMemoryHistory({ initialEntries: [path] })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={createAppRouter(history)} />
    </QueryClientProvider>,
  )
  await screen.findByRole('navigation', { name: '主导航' })
  return history
}

/**
 * Card R10.22 made /store a real page, and a failing route body takes the
 * whole shell down with it — so the aria-current check for /store mounts the
 * same router under the full shell provider stack (fake Api answering the
 * store reads, fake platform, toast + dialog hosts).
 */
async function renderRailAtStore(): Promise<void> {
  const history = createMemoryHistory({ initialEntries: ['/store'] })
  const { api } = createFakeApi((request) => {
    const { method } = request
    const { pathname } = request.url
    if (method === 'GET' && pathname === '/api/v1/store/catalog') {
      return jsonResponse(200, { items: [], nextCursor: null, fetchedAt: '2026-12-01T08:00:00.000Z', stale: false })
    }
    if (method === 'GET' && pathname === '/api/v1/store/installed') {
      return jsonResponse(200, { items: [], nextCursor: null })
    }
    if (method === 'POST' && pathname === '/api/v1/store/check') {
      return jsonResponse(200, { items: [] })
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no route' } })
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ApiProvider api={api}>
        <PlatformProvider platform={createFakePlatform()}>
          <ToastHost labels={{ close: '关闭' }}>
            <DialogHost>
              <RouterProvider router={createAppRouter(history)} />
            </DialogHost>
          </ToastHost>
        </PlatformProvider>
      </ApiProvider>
    </QueryClientProvider>,
  )
  await screen.findByRole('navigation', { name: '主导航' })
}

/** One unread notification for the bell's badge. */
function unreadNotification(id: string): Record<string, unknown> {
  return { id, level: 'info', title: `通知 ${id}`, createdAt: '2026-12-01T08:00:00.000Z' }
}

function notificationsHandler(items: Record<string, unknown>[]): FetchHandler {
  return (request) => {
    if (request.method === 'GET' && request.url.pathname === '/api/v1/notifications') {
      return jsonResponse(200, { items, nextCursor: null })
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }
}

/**
 * The rail under the real provider stack (Api over fake fetch + query
 * client + toast host), as the app shell hosts it.
 */
async function renderRailWithProviders(handler: FetchHandler): Promise<void> {
  const history = createMemoryHistory({ initialEntries: ['/'] })
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={createFakeApi(handler).api}>
        <ToastHost labels={{ close: '关闭' }}>
          <RouterProvider router={createAppRouter(history)} />
        </ToastHost>
      </ApiProvider>
    </QueryClientProvider>,
  )
  await screen.findByRole('navigation', { name: '主导航' })
}

/** aria-labels of every focusable rail entry, in DOM (top→bottom) order. */
function railEntryNames(container: ParentNode = document): string[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>('nav button, nav a'),
    (element) => element.getAttribute('aria-label') ?? '',
  )
}

describe('NavRail', () => {
  it('renders the main destinations, the Agent placeholder disabled, and the bottom group', async () => {
    await renderRailAt('/')
    for (const name of ['工作', 'Flow', '插件', '工具', '帮助', '设置']) {
      expect(screen.getByRole('link', { name })).toBeTruthy()
    }
    // R105: the reserved Agent slot is rendered, not wired — disabled, with
    // the 即将推出 tooltip/accessible name instead of a destination.
    const agent = screen.getByRole('button', { name: '即将推出' })
    expect(agent.getAttribute('aria-disabled')).toBe('true')
    expect(agent.getAttribute('disabled')).not.toBeNull()
    // E236 revised (R126 ②; R135 card R10.24 made it a profile link): the
    // avatar is the rail's on every host — here (no reserve) it sits in the
    // rail top row, outside the nav element.
    expect(screen.getByRole('link', { name: '用户头像' })).toBeTruthy()
    expect(document.querySelector('[data-part="rail-top"]')?.querySelector('a[aria-label="用户头像"]')).not.toBeNull()
  })

  // R106 (card U14, superseding R105's leading fold handle): no collapse
  // control exists anywhere in the rail, in either wording.
  it('renders no fold handle and no expand handle (R106)', async () => {
    await renderRailAt('/')
    expect(screen.queryByRole('button', { name: '折叠导航条' })).toBeNull()
    expect(screen.queryByRole('button', { name: '展开导航条' })).toBeNull()
    expect(document.querySelector('[data-part="rail-float-handle"]')).toBeNull()
  })

  it('is top-aligned: the main entries start the rail and no reserve rides inside it (R105/R106)', async () => {
    await renderRailAt('/')
    const nav = screen.getByRole('navigation', { name: '主导航' })
    // No macOS traffic-light spacer, and no avatar entry inside the nav —
    // R126 ② puts it in the rail top row (a sibling above the nav).
    expect(document.querySelector('[data-part="traffic-light-inset"]')).toBeNull()
    expect(within(nav).queryByRole('button', { name: '用户头像' })).toBeNull()
    expect(within(nav).queryByRole('link', { name: '用户头像' })).toBeNull()
    expect(document.querySelector('[data-part="rail-top"]')).not.toBeNull()
    // Top→bottom order (R106: no fold handle): 工作, Flow, Agent(即将推出),
    // 插件, 工具 (R124, card U21), then 帮助 → theme → 设置 (bell needs
    // providers).
    expect(railEntryNames()).toEqual([
      '工作',
      'Flow',
      '即将推出',
      '插件',
      '工具',
      '帮助',
      '切换到暗色主题',
      '设置',
    ])
    // The old entries left the rail with R105.
    expect(screen.queryByRole('link', { name: '会话' })).toBeNull()
    expect(screen.queryByRole('link', { name: '定时任务' })).toBeNull()
    expect(screen.queryByRole('button', { name: '翻译' })).toBeNull()
    expect(screen.queryByRole('button', { name: '绘画' })).toBeNull()
  })

  it.each([
    ['/', '工作'],
    ['/workflows', 'Flow'],
    ['/store', '插件'],
    ['/tools', '工具'],
    ['/about', '帮助'],
    // /schedules and /extensions dropped (R105, card U13): neither route
    // renders a rail link any more, so neither can carry aria-current.
    // /settings/* dropped (R100, card U5): the settings window replaces the
    // whole shell, so the rail — and with it the aria-current marking — is
    // not rendered while a settings route is active.
  ] as const)('marks the item owning %s with aria-current="page"', async (path, name) => {
    if (path === '/store') await renderRailAtStore()
    else await renderRailAt(path)
    expect(screen.getByRole('link', { name }).getAttribute('aria-current')).toBe('page')
  })

  it('marks nothing current on a session detail page', async () => {
    await renderRailAt('/sessions/s-abc123')
    for (const name of ['工作', 'Flow', '插件', '设置']) {
      expect(screen.getByRole('link', { name }).getAttribute('aria-current')).toBeNull()
    }
  })

  // Card U-A (Cherry `SidebarList.tsx` `shell-navigation-item` +
  // `ShellNavigation.css` [data-active='true']): 36px circular entries with
  // 18px stroke-1.6 glyphs — was 32px / radius 10 / 16px / 1.75 — and the
  // current item in the NEUTRAL --bg-muted/--text pair, never the honey
  // accent, while idle entries keep the quiet hover surface.
  it('renders 36px circular entries with 18px stroke-1.6 glyphs and the neutral current tone (U-A)', async () => {
    await renderRailAt('/')
    const entry = screen.getByRole('link', { name: 'Flow' })
    expect(entry.className).toContain('h-9')
    expect(entry.className).toContain('w-9')
    expect(entry.className).toContain('rounded-full')
    expect(entry.className).not.toContain('rounded-[10px]')
    expect(entry.className).toContain('[&_svg]:h-[18px]')
    expect(entry.className).toContain('[&_svg]:w-[18px]')
    expect(entry.querySelector('svg')?.getAttribute('stroke-width')).toBe('1.6')
    const current = screen.getByRole('link', { name: '工作' })
    expect(current.getAttribute('aria-current')).toBe('page')
    expect(current.className).toContain('bg-[color:var(--bg-muted)]')
    expect(current.className).toContain('text-[color:var(--text)]')
    expect(current.className).not.toContain('--accent')
    expect(entry.className).toContain('text-[color:var(--text-2)]')
    expect(entry.className).toContain('hover:bg-[color:var(--bg-hover)]')
  })

  it('navigates when the focused item receives Enter or Space', async () => {
    const history = await renderRailAt('/')

    const workflows = screen.getByRole('link', { name: 'Flow' })
    workflows.focus()
    expect(document.activeElement).toBe(workflows)
    fireEvent.keyDown(workflows, { key: 'Enter' })
    expect(history.location.pathname).toBe('/flow') // R40: the canvas entry
    expect(await screen.findByRole('heading', { name: '工作流' })).toBeTruthy()

    const store = screen.getByRole('link', { name: '插件' })
    store.focus()
    expect(document.activeElement).toBe(store)
    fireEvent.keyDown(store, { key: ' ' })
    expect(history.location.pathname).toBe('/store')

    // 帮助 owns the /about route (§9.4): keyboard activation lands there.
    const help = screen.getByRole('link', { name: '帮助' })
    expect(help.getAttribute('href')).toBe('/about')
    fireEvent.click(help)
    expect(history.location.pathname).toBe('/about')
    // R87 (card U5): the about page has no in-page heading — the page marker
    // proves the navigation landed.
    await waitFor(() => {
      expect(document.querySelector('[data-page="settings-about"]')).not.toBeNull()
    })
  })

  it('the disabled Agent placeholder never navigates', async () => {
    const history = await renderRailAt('/')
    const agent = screen.getByRole('button', { name: '即将推出' })
    fireEvent.click(agent)
    expect(history.location.pathname).toBe('/')
  })

  it('mounts the bell in the bottom group with the unread badge under providers (R105)', async () => {
    await renderRailWithProviders(notificationsHandler([unreadNotification('n_1')]))

    const bell = await screen.findByRole('button', { name: '通知中心' })
    const badge = within(bell).queryAllByText('1').find((node) => node.getAttribute('data-part') === 'notification-badge')
    expect(badge).not.toBeNull()

    // R105 bottom order (R106: no fold handle): 帮助 → theme → bell → 设置.
    expect(railEntryNames()).toEqual([
      '工作',
      'Flow',
      '即将推出',
      '插件',
      '工具',
      '帮助',
      '切换到暗色主题',
      '通知中心',
      '设置',
    ])
  })

  it('keeps the rail badge-free when everything is read', async () => {
    await renderRailWithProviders(notificationsHandler([]))

    // Expanded rail: the bell is there, but no badge at zero unread.
    const bell = await screen.findByRole('button', { name: '通知中心' })
    expect(within(bell).queryByText('0')).toBeNull()
  })

  // §9.4 walkthrough fix 4 / F4.7: a quick light/dark switch at the rail's
  // bottom — no need to walk into settings for the most common flip.
  it('offers a theme toggle that flips the applied theme', async () => {
    await renderRailAt('/')
    const toggle = screen.getByRole('button', { name: '切换到暗色主题' })
    fireEvent.click(toggle)
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(useThemeStore.getState().theme).toBe('dark')
    expect(screen.getByRole('button', { name: '切换到亮色主题' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '切换到亮色主题' }))
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(useThemeStore.getState().theme).toBe('light')
  })

  // R105 kept: the macOS desktop branch leaves zero top reserve in the rail
  // itself. R122 ③ (card R7.1) moved the avatar into the rail; R126 ② (card
  // R9.2) fixed the split: with a leading reserve — the measured one or the
  // env() fallback — the top-left corner belongs to the traffic lights (the
  // rail top row renders the empty `rail-drag-region` placeholder), the
  // rail's bottom group closes with `rail-avatar` (Cherry's
  // `showUserInFooter`; card U-A puts it last) and the band pads past the
  // rail (R126 ③).
  it('stays free of the traffic-light reserve on a macOS desktop (env() fallback counts as a reserve)', async () => {
    const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15'
    const realUA = window.navigator.userAgent
    Object.defineProperty(window.navigator, 'userAgent', { value: MAC_UA, configurable: true })
    try {
      render(
        <QueryClientProvider client={new QueryClient()}>
          <PlatformProvider platform={createFakePlatform({ desktop: true })}>
            <RouterProvider router={createAppRouter()} />
          </PlatformProvider>
        </QueryClientProvider>,
      )
      await screen.findByRole('navigation', { name: '主导航' })
      expect(document.querySelector('[data-part="traffic-light-inset"]')).toBeNull()
      const nav = screen.getByRole('navigation', { name: '主导航' })
      // No avatar in the MAIN group on any platform.
      const bottom = nav.querySelector('[data-part="rail-bottom"]')
      const mainGroup = Array.from(nav.children).filter((child) => child !== bottom)
      for (const group of mainGroup) {
        expect(group.querySelector('a[aria-label="用户头像"], button[aria-label="用户头像"]')).toBeNull()
      }
      // The fallback reserve puts the avatar in the bottom group — LAST in
      // it, after settings (card U-A, Cherry's SidebarFooter user-last).
      expect(bottom).not.toBeNull()
      expect(bottom!.lastElementChild?.getAttribute('data-part')).toBe('rail-avatar')
      expect(bottom!.lastElementChild?.getAttribute('aria-label')).toBe('用户头像')
      // R126 ②: the rail top row is the empty drag placeholder — no avatar
      // there either, and no content the corner would sit on.
      const railTop = document.querySelector<HTMLElement>('[data-part="rail-drag-region"]')
      expect(railTop).not.toBeNull()
      expect(railTop?.className).toContain('h-11')
      expect(railTop?.childElementCount).toBe(0)
      // R126 ③ (E242): the band pads past the rail — the 80px env() reserve
      // minus the 50px rail plus the 2px gap — and renders no avatar itself
      // (R126 ②).
      const band = document.querySelector<HTMLElement>('[data-part="title-band"]')
      expect(band?.style.paddingLeft).toBe('32px')
      expect(band?.querySelector('button[aria-label="用户头像"]')).toBeNull()
    } finally {
      cleanup()
      Object.defineProperty(window.navigator, 'userAgent', { value: realUA, configurable: true })
    }
  })

  // E236 (specs/web R122 ③, card R7.1) + card U-A (Cherry's SidebarFooter
  // renders the user last): with the MEASURED macOS reserve the bottom group
  // is 帮助 → theme → (bell) → 设置 → rail-avatar.
  it('closes the bottom group with the measured rail avatar on a macOS desktop (E236, U-A)', async () => {
    const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15'
    const realUA = window.navigator.userAgent
    Object.defineProperty(window.navigator, 'userAgent', { value: MAC_UA, configurable: true })
    const overlay = installWindowControlsOverlay({
      visible: true,
      rect: { x: 88, width: window.innerWidth - 88, height: 40 },
    })
    try {
      render(
        <QueryClientProvider client={new QueryClient()}>
          <PlatformProvider platform={createFakePlatform({ desktop: true })}>
            <RouterProvider router={createAppRouter()} />
          </PlatformProvider>
        </QueryClientProvider>,
      )
      await screen.findByRole('navigation', { name: '主导航' })
      const nav = screen.getByRole('navigation', { name: '主导航' })
      const bottom = nav.querySelector('[data-part="rail-bottom"]')
      expect(bottom).not.toBeNull()
      const avatar = bottom!.lastElementChild
      expect(avatar?.getAttribute('data-part')).toBe('rail-avatar')
      expect(avatar?.getAttribute('aria-label')).toBe('用户头像')
      // Preceded by the same entries as before (bell gated without providers).
      expect(railEntryNames()).toEqual([
        '工作',
        'Flow',
        '即将推出',
        '插件',
        '工具',
        '帮助',
        '切换到暗色主题',
        '设置',
        '用户头像',
      ])
      // R126 ③ (E241 ②): the corner stays the empty rail-top drag block and
      // the band pads 88 − 50 + 2 = 40px past the rail, avatar-free.
      const dragRegion = document.querySelector<HTMLElement>('[data-part="rail-drag-region"]')
      expect(dragRegion).not.toBeNull()
      expect(dragRegion?.childElementCount).toBe(0)
      const band = document.querySelector<HTMLElement>('[data-part="title-band"]')
      expect(band?.style.paddingLeft).toBe('40px')
      expect(band?.querySelector('button[aria-label="用户头像"]')).toBeNull()
    } finally {
      overlay.remove()
      cleanup()
      Object.defineProperty(window.navigator, 'userAgent', { value: realUA, configurable: true })
    }
  })

  // Windows/Linux UA and browser: no rail-avatar (the footer avatar is the
  // macOS-reserve shape only) — R126 ②: the avatar sits in the rail top row
  // instead, and the band renders none (E236 revised).
  it.each([
    ['Windows desktop', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36', true],
    ['Linux desktop', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126 Safari/537.36', true],
    ['browser', window.navigator.userAgent, false],
  ] as const)('renders no rail avatar on the %s', async (_name, ua, desktop) => {
    const realUA = window.navigator.userAgent
    Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true })
    try {
      render(
        <QueryClientProvider client={new QueryClient()}>
          <PlatformProvider platform={createFakePlatform({ desktop })}>
            <RouterProvider router={createAppRouter()} />
          </PlatformProvider>
        </QueryClientProvider>,
      )
      await screen.findByRole('navigation', { name: '主导航' })
      expect(document.querySelector('[data-part="rail-avatar"]')).toBeNull()
      // E236 revised (R126 ②): the rail top row carries the avatar; the band
      // never does.
      const railTop = document.querySelector<HTMLElement>('[data-part="rail-top"]')
      expect(railTop?.querySelector('a[aria-label="用户头像"]')).not.toBeNull()
      const band = document.querySelector<HTMLElement>('[data-part="title-band"]')
      expect(band?.querySelector('button[aria-label="用户头像"]')).toBeNull()
    } finally {
      cleanup()
      Object.defineProperty(window.navigator, 'userAgent', { value: realUA, configurable: true })
    }
  })

  // R135 (card R10.24): both landing points are the shared AccountAvatar and
  // keep their exact markers — `rail-top-avatar` in the rail top row on the
  // browser shape, `rail-avatar` leading the bottom group on the macOS shape
  // (the corner stays the empty drag placeholder).
  it('keeps both avatar landing points in place with the R135 markers', async () => {
    const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15'
    const realUA = window.navigator.userAgent
    try {
      render(
        <QueryClientProvider client={new QueryClient()}>
          <PlatformProvider platform={createFakePlatform({ desktop: false })}>
            <RouterProvider router={createAppRouter()} />
          </PlatformProvider>
        </QueryClientProvider>,
      )
      await screen.findByRole('navigation', { name: '主导航' })
      const railTopAvatar = document.querySelector('[data-part="rail-top-avatar"]')
      expect(railTopAvatar).not.toBeNull()
      expect(document.querySelector('[data-part="rail-top"]')?.contains(railTopAvatar)).toBe(true)
      expect(railTopAvatar?.getAttribute('aria-label')).toBe('用户头像')
      expect(document.querySelector('[data-part="rail-avatar"]')).toBeNull()
      cleanup()
      Object.defineProperty(window.navigator, 'userAgent', { value: MAC_UA, configurable: true })
      render(
        <QueryClientProvider client={new QueryClient()}>
          <PlatformProvider platform={createFakePlatform({ desktop: true })}>
            <RouterProvider router={createAppRouter()} />
          </PlatformProvider>
        </QueryClientProvider>,
      )
      await screen.findByRole('navigation', { name: '主导航' })
      const footerAvatar = document.querySelector('[data-part="rail-avatar"]')
      expect(footerAvatar).not.toBeNull()
      // Card U-A: the avatar closes the bottom group (after settings).
      expect(document.querySelector('[data-part="rail-bottom"]')?.lastElementChild).toBe(footerAvatar)
      expect(footerAvatar?.getAttribute('aria-label')).toBe('用户头像')
      expect(document.querySelector('[data-part="rail-top-avatar"]')).toBeNull()
      expect(document.querySelector('[data-part="rail-drag-region"]')).not.toBeNull()
    } finally {
      cleanup()
      Object.defineProperty(window.navigator, 'userAgent', { value: realUA, configurable: true })
    }
  })
})
