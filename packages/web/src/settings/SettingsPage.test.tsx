/*
 * Settings window shell (card U1, specs/web/SPEC.md R71–R73): the window
 * title bar (返回 + desktop-only window keys), the Cherry-shaped navigation
 * column (untitled head group, 工具/运行/效率/其他 captions, Beta badge,
 * 32px rows), every nav entry resolving to a real page module (the honest
 * placeholder cards included), and the compact settings search. The page
 * mounts in a minimal memory-history router — no providers needed beyond
 * queries + the toast host; without an Api the queries stay disabled. Every
 * changed assertion here is a deliberate R71–R73 behaviour change (card
 * report); R134's profile page lives in SettingsPage.account.test.tsx.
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
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import type { Platform } from '@infinia/v2-client'

import { changeAppLanguage, initI18n } from '../i18n/index.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import { createFakePlatform } from '../test/fakePlatform.js'
import { installWindowControlsOverlay } from '../test/windowControlsOverlay.js'
import { SETTINGS_ICONS } from './navIcons.js'
import { SETTINGS_GROUPS } from './sections.js'
import { SettingsPage } from './SettingsPage.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

// Returns the created router so tests can read the location state.
async function renderSettingsAt(section: string, navName = '设置', platform: Platform | undefined = undefined) {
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
          <PlatformProvider platform={platform}>
            <RouterProvider router={router} />
          </PlatformProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
  await screen.findByRole('navigation', { name: navName })
  return router
}

// Card U3 landed 默认模型 between 智能体服务 and 本地模型 (R72): 27 entries.
const NAV_GROUPS: ReadonlyArray<readonly [string, string, readonly string[], readonly string[]]> = [
  ['head', '', ['个人信息', '模型服务', '智能体服务', '默认模型', '本地模型', '统一网关'], ['profile', 'providers', 'agentService', 'defaultModel', 'localModels', 'apiGateway']],
  ['tools', '工具', ['MCP', '技能', '内置工具', '权限', '网络搜索'], ['mcp', 'skills', 'builtinTools', 'permissions', 'webSearch']],
  ['runtime', '运行', ['通用', '外观', '通知', '语音', '数据', '归档', '用量', '对话'], ['general', 'appearance', 'notifications', 'voice', 'dataUsage', 'archive', 'usage', 'chat']],
  ['efficiency', '效率', ['渠道', '设备互联', '快捷键', '快捷助手', '划词助手'], ['channels', 'deviceConnections', 'shortcuts', 'quickAssistant', 'anticipateHelper']],
  ['other', '其他', ['日志', '更新', '关于'], ['logs', 'updates', 'about']],
]

describe('Settings window shell (card U1, R71)', () => {
  it('renders the 返回 title bar and no window keys in the browser (E154)', async () => {
    await renderSettingsAt('general')
    const back = screen.getByRole('button', { name: '返回' })
    expect(back.getAttribute('data-part')).toBe('settings-back')
    expect(document.querySelector('[data-part="settings-titlebar"]')).not.toBeNull()
    // R71: the window keys belong to the frameless desktop chrome only.
    expect(document.querySelector('[data-part="settings-window-controls"]')).toBeNull()
  })

  it('renders the desktop window keys on the frameless desktop chrome (E154)', async () => {
    await renderSettingsAt('general', '设置', createFakePlatform({ desktop: true }))
    const controls = document.querySelector('[data-part="settings-window-controls"]')
    expect(controls).not.toBeNull()
    // R126 ⑤ (card R9.4): the keys fill the 44px title row (--tabbar-h).
    expect(controls?.firstElementChild?.className).toContain('h-[var(--tabbar-h)]')
    expect(document.querySelector('[data-part="settings-window-minimize"]')).not.toBeNull()
    expect(document.querySelector('[data-part="settings-window-maximize"]')).not.toBeNull()
    expect(document.querySelector('[data-part="settings-window-close"]')).not.toBeNull()
  })

  it('navigates home when 返回 is clicked', async () => {
    const router = await renderSettingsAt('general')
    fireEvent.click(screen.getByRole('button', { name: '返回' }))
    // The shell test router only knows /settings/$section — the jump must
    // resolve to the root path ('/'), i.e. leave the settings route.
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/')
    })
  })
})

describe('Settings navigation matches the Cherry window (card U1, R72)', () => {
  afterEach(async () => {
    cleanup()
    await changeAppLanguage('zh')
  })

  it('orders the groups 无标题首组 → 工具 → 运行 → 效率 → 其他 with Cherry item order (E152)', async () => {
    await renderSettingsAt('general')
    const groups = [...document.querySelectorAll('[data-part="settings-group"]')]
    expect(groups.map((group) => group.getAttribute('data-group'))).toEqual(
      NAV_GROUPS.map(([id]) => id),
    )
    const titles = groups.map(
      (group) => group.querySelector('[data-part="settings-nav-group-title"]')?.textContent ?? null,
    )
    expect(titles).toEqual(NAV_GROUPS.map(([, title]) => (title === '' ? null : title)))
    // E152: the 插件商店 entry is gone from the sidebar.
    expect(screen.queryByText('插件商店')).toBeNull()
    const items = groups.map((group) => [...group.querySelectorAll('[data-part="settings-nav-item"]')])
    expect(items.map((groupItems) => groupItems.map((item) => item.getAttribute('data-section')))).toEqual(
      NAV_GROUPS.map(([, , , ids]) => ids),
    )
    const labels = items.map((groupItems) =>
      groupItems.map((item) => item.querySelector('[data-part="settings-nav-label"]')?.textContent),
    )
    expect(labels).toEqual(NAV_GROUPS.map(([, , groupLabels]) => groupLabels))
    expect(labels.flat()).toHaveLength(27)
  })

  it('renders the Cherry nav copy in English (E153)', async () => {
    await changeAppLanguage('en')
    await renderSettingsAt('general', 'Settings')
    const titles = [...document.querySelectorAll('[data-part="settings-nav-group-title"]')].map(
      (node) => node.textContent,
    )
    expect(titles).toEqual(['Tools', 'Runtime', 'Efficiency', 'Other'])
    for (const label of [
      'Account',
      'Model Services',
      'Agent services',
      'Default Model',
      'Local Models',
      'Unified Gateway',
      'MCP',
      'Skills',
      'Built-in Tools',
      'Permissions',
      'Web Search',
      'General',
      'Appearance',
      'Notifications',
      'Voice',
      'Data',
      'Archive',
      'Usage',
      'Chat',
      'Channels',
      'Device Connections',
      'Shortcuts',
      'Quick Assistant',
      'Selection Assistant',
      'Logs',
      'Updates',
      'About',
    ]) {
      // 智能体服务's accessible name grows the Beta suffix — prefix match.
      expect(screen.getAllByRole('link', { name: new RegExp(`^${label}`) }).length).toBeGreaterThan(0)
    }
  })

  it('gives every nav item exactly one icon (E155) and every section an icon component', async () => {
    await renderSettingsAt('general')
    const items = [...document.querySelectorAll('[data-part="settings-nav-item"]')]
    expect(items).toHaveLength(27)
    for (const item of items) {
      const icons = item.querySelectorAll('[data-part="settings-nav-icon"]')
      expect(icons).toHaveLength(1)
      expect(icons[0]?.querySelector('svg')).not.toBeNull()
    }
    for (const group of SETTINGS_GROUPS) {
      for (const section of group.sections) {
        expect(SETTINGS_ICONS[section.icon]).toBeTypeOf('function')
      }
    }
    expect(Object.keys(SETTINGS_ICONS)).toHaveLength(27)
  })

  it('marks the active item with aria-current and the grey highlight (E156)', async () => {
    await renderSettingsAt('general')
    const items = [...document.querySelectorAll('[data-part="settings-nav-item"]')]
    const active = items.find((item) => item.getAttribute('data-section') === 'general')
    expect(active?.getAttribute('aria-current')).toBe('page')
    // R128 ① (E246): the active ground is the muted tone (was --bg-hover).
    expect(active?.className).toContain('--bg-muted')
    expect(active?.className).toContain('rounded-[10px]')
    expect(active?.className).toContain('h-8')
    for (const item of items.filter((candidate) => candidate !== active)) {
      expect(item.getAttribute('aria-current')).toBeNull()
      expect(item.className).not.toContain('--bg-hover')
      expect(item.className).toContain('--bg-muted')
    }
  })

  it('carries the Beta badge on 智能体服务 only (E156)', async () => {
    await renderSettingsAt('agentService')
    const badge = document.querySelector('[data-part="settings-nav-badge"]')
    expect(badge?.textContent).toBe('Beta')
    const owner = badge?.closest('[data-part="settings-nav-item"]')
    expect(owner?.getAttribute('data-section')).toBe('agentService')
  })
})

describe('Settings pages render no in-page heading (card U5, R87)', () => {
  it.each(['providers', 'general', 'voice', 'logs'])(
    'renders no section title inside %s and labels the content region instead',
    async (section) => {
      await renderSettingsAt(section)
      expect(document.querySelector('[data-part="settings-section-title"]')).toBeNull()
      const detail = document.querySelector('[data-part="settings-detail"]')
      expect(detail?.getAttribute('aria-label')).toBeTruthy()
      // R128 ② (E227 修订/E243, card R9.4): the detail area is a plain
      // layout box — no padding, no own scrolling; the section body's
      // content column (settings-column) owns both.
      expect(detail?.className).not.toContain('p-6')
      expect(detail?.className).not.toContain('overflow-auto')
      expect(document.querySelectorAll('[data-part="settings-column"]')).toHaveLength(1)
    },
  )
})

// Card U20 (specs/web R26/R100, user defect: on the real macOS desktop the
// traffic lights overlapped the 返回 button of the settings title bar — the
// pre-U5 bar carried no leading inset at all, and the U5+ bar let the
// button's optical -ml-1 pull its box 4px INTO the reserved zone). The
// layout classes are asserted as strings (no CSS loads in jsdom), the
// desktop chrome through the fake platform + macOS UA like
// WindowControls.test.tsx does.
const REAL_UA = window.navigator.userAgent
const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15'

function setUA(ua: string): void {
  Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true })
}

describe('Settings title bar traffic-light reserve (card U20, R26/R100)', () => {
  const overlayHandles: Array<ReturnType<typeof installWindowControlsOverlay>> = []

  afterEach(() => {
    for (const handle of overlayHandles.splice(0)) handle.remove()
    setUA(REAL_UA)
  })

  it('pads past the traffic lights and starts 返回 at the reserve edge on a macOS desktop (E230)', async () => {
    setUA(MAC_UA)
    await renderSettingsAt('general', '设置', createFakePlatform({ desktop: true }))
    const titlebar = document.querySelector<HTMLElement>('[data-part="settings-titlebar"]')
    expect(titlebar).not.toBeNull()
    // R26 leading inset: the same env() expression as the main band.
    expect(titlebar?.style.paddingLeft).toBe('env(titlebar-area-x, 80px)')
    // The band is one 44px row (--tabbar-h, R126 ⑤/E230 修订), nothing
    // clipped above it.
    expect(titlebar?.className).toContain('h-[var(--tabbar-h)]')
    // R26 empty-corner drag block over the traffic lights.
    const drag = document.querySelector<HTMLElement>('[data-part="settings-titlebar-drag-region"]')
    expect(drag).not.toBeNull()
    expect(drag?.style.width).toBe('env(titlebar-area-x, 80px)')
    // U20: 返回 sits to the RIGHT of the traffic-light zone — no negative
    // margin pulls its box into the 80px reserve (the main band's avatar
    // slot starts exactly at the inset edge too). The pre-U20 button carried
    // -ml-1 unconditionally and started at 76px.
    const back = screen.getByRole('button', { name: '返回' })
    expect(back.getAttribute('data-part')).toBe('settings-back')
    expect(back.className).not.toContain('-ml-1')
    // macOS draws the system lights; the self-drawn keys stay off (R71).
    expect(document.querySelector('[data-part="settings-window-controls"]')).toBeNull()
  })

  it('keeps the plain browser bar: no inset, no drag block, optical -ml-1 (E230)', async () => {
    await renderSettingsAt('general')
    const titlebar = document.querySelector<HTMLElement>('[data-part="settings-titlebar"]')
    expect(titlebar?.style.paddingLeft).toBe('')
    expect(document.querySelector('[data-part="settings-titlebar-drag-region"]')).toBeNull()
    const back = screen.getByRole('button', { name: '返回' })
    expect(back.className).toContain('-ml-1')
  })

  // R122 ④ (card R7.1): with the measured macOS reserve the bar pads by the
  // measured width and 「返回」 starts exactly at the reserve edge — no
  // negative margin (E230's "80px" reads as "the leading reserve").
  it('pads by the measured reserve and starts 返回 at its edge with the overlay (R122 ④/E230)', async () => {
    setUA(MAC_UA)
    overlayHandles.push(installWindowControlsOverlay({ visible: true, rect: { x: 88, width: window.innerWidth - 88, height: 40 } }))
    await renderSettingsAt('general', '设置', createFakePlatform({ desktop: true }))
    const titlebar = document.querySelector<HTMLElement>('[data-part="settings-titlebar"]')
    expect(titlebar?.style.paddingLeft).toBe('88px')
    const drag = document.querySelector<HTMLElement>('[data-part="settings-titlebar-drag-region"]')
    expect(drag).not.toBeNull()
    expect(drag?.style.width).toBe('88px')
    const back = screen.getByRole('button', { name: '返回' })
    expect(back.getAttribute('data-part')).toBe('settings-back')
    expect(back.className).not.toContain('-ml-1')
    expect(document.querySelector('[data-part="settings-window-controls"]')).toBeNull()
  })
})

describe('Settings sections carry real pages (card U1, R72)', () => {
  // R134 (card R10.24): /settings/profile is a real page now — the routing
  // case lives in SettingsPage.account.test.tsx.

  it('renders the W9 permissions page through the settings routing (deep link)', async () => {
    await renderSettingsAt('permissions')
    expect(document.querySelector('[data-page="settings-permissions"]')).not.toBeNull()
    const rows = document.querySelectorAll('[data-part="sandbox-table"] [data-sandbox-level]')
    expect(rows).toHaveLength(3)
    expect(screen.queryByText('此功能尚未提供')).toBeNull()
  })

  it('renders the R13 providers page through the settings routing (deep link)', async () => {
    // R72 (card U1): the wiring contract is this card's; the page's own
    // internals stay with the providers cards (ProvidersPage.test).
    await renderSettingsAt('providers')
    expect(document.querySelector('[data-page="settings-providers"]')).not.toBeNull()
    expect(screen.queryByText('此功能尚未提供')).toBeNull()
  })

  it('renders the F4.5 MCP page for the mcp section', async () => {
    await renderSettingsAt('mcp')
    // R101 (card U5): the content region's accessible label says where we
    // are and the page renders no in-page title; the MCP page's internals
    // are card U8's R88 layout — the 添加 split button (Cherry copy).
    expect(screen.getByRole('button', { name: '添加' })).toBeTruthy()
    expect(document.querySelector('[data-part="page-title"]')).toBeNull()
    expect(document.querySelector('[data-part="settings-detail"]')?.getAttribute('aria-label')).toBe('MCP')
  })

  it('renders the skills settings page for the skills section', async () => {
    await renderSettingsAt('skills')
    // R101 (card U5): the content region's accessible label says where we
    // are and the page renders no in-page title; the R89 page's own internals
    // belong to card U8 (its empty state here proves the page rendered
    // without an Api).
    expect(document.querySelector('[data-part="settings-detail"]')?.getAttribute('aria-label')).toBe('技能')
    expect(document.querySelector('[data-page="settings-skills"]')).not.toBeNull()
    expect(document.querySelector('[data-part="page-title"]')).toBeNull()
    expect(screen.getByText('暂无资源')).toBeTruthy()
  })

  it('renders the honest placeholder card for a Cherry section we do not have (E157)', async () => {
    await renderSettingsAt('voice')
    expect(document.querySelector('[data-page="settings-voice"]')).not.toBeNull()
    expect(document.querySelector('[data-part="settings-placeholder-card"]')).not.toBeNull()
    // R87: the honest note stays; the section name lives only in the aria-label.
    expect(screen.getByText('此功能尚未提供')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: '语音' })).toBeNull()
    expect(document.querySelector('[data-part="settings-detail"]')?.getAttribute('aria-label')).toBe('语音')
  })

  it('deep-links into every placeholder section and keeps the shell', async () => {
    // profile left the placeholder set with card R10.24 (R134): its section
    // now renders the real account + cloud-service page.
    for (const section of [
      'agentService',
      'localModels',
      'apiGateway',
      'builtinTools',
      'archive',
      'channels',
      'deviceConnections',
      'quickAssistant',
      'anticipateHelper',
    ]) {
      // One fresh mount per deep link (renderSettingsAt remounts the router).
      await renderSettingsAt(section)
      expect(document.querySelector(`[data-page="settings-${section}"]`)).not.toBeNull()
      cleanup()
    }
  })

  it('keeps a placeholder for an unknown deep-linked section', async () => {
    await renderSettingsAt('definitely-not-a-section')
    // R87 (card U5): no heading — the raw id stays in the content region's
    // aria-label only, and the honest no-content line renders.
    expect(screen.getByText('这一部分还没有内容')).toBeTruthy()
    expect(document.querySelector('[data-part="settings-detail"]')?.getAttribute('aria-label')).toBe(
      'definitely-not-a-section',
    )
    expect(screen.queryByRole('heading', { name: 'definitely-not-a-section' })).toBeNull()
  })

  it('navigates between sections through the group nav', async () => {
    // 语音 renders a placeholder page owned by this card — the assertion
    // stays inside the shell contract, off sibling pages' internals.
    const router = await renderSettingsAt('general')
    fireEvent.click(screen.getByRole('link', { name: '语音' }))
    await waitFor(() => {
      expect(document.querySelector('[data-page="settings-voice"]')).not.toBeNull()
    })
    expect(router.state.location.pathname).toBe('/settings/voice')
    const active = document.querySelector('[data-part="settings-nav-item"][data-section="voice"]')
    expect(active?.getAttribute('aria-current')).toBe('page')
  })

  it('routes dataUsage to the data half and usage to the usage half (E157)', async () => {
    await renderSettingsAt('dataUsage')
    expect(document.querySelector('[data-page="settings-data"]')).not.toBeNull()
    // R92 (card U7): the data page carries the 数据目录 card (its caption
    // doubles as the sub-nav entry label).
    expect(screen.getAllByText('数据目录').length).toBeGreaterThan(0)
    expect(document.querySelector('[data-part="usage-chart"]')).toBeNull()
    cleanup()
    await renderSettingsAt('usage')
    expect(document.querySelector('[data-page="settings-usage"]')).not.toBeNull()
    // No Api here: the usage query stays pending, but the usage half's own
    // overview header proves it is the usage page (R93, card U7).
    expect(document.querySelector('[data-part="usage-overview"]')).not.toBeNull()
    expect(screen.queryByText('数据目录')).toBeNull()
  })
})

// Card U1 (specs/web/SPEC.md R73): the compact settings search — the header
// icon swaps in the field, results jump to the section, empty queries show
// the honest no-results line.
describe('Settings search (card U1, R73)', () => {
  afterEach(async () => {
    cleanup()
    await changeAppLanguage('zh')
  })

  async function openSearch(navName = '设置') {
    const router = await renderSettingsAt('general', navName)
    fireEvent.click(screen.getByRole('button', { name: '搜索设置' }))
    expect(document.querySelector('[data-part="settings-search-input"]')).not.toBeNull()
    return router
  }

  it('swaps the 设置 heading for the search field and back', async () => {
    await openSearch()
    expect(document.querySelector('[data-part="settings-nav-header"]')).toBeNull()
    const input = document.querySelector<HTMLInputElement>('[data-part="settings-search-input"]')
    expect(input?.getAttribute('placeholder')).toBe('搜索设置')
    fireEvent.keyDown(input!, { key: 'Escape' })
    expect(document.querySelector('[data-part="settings-nav-header"]')).not.toBeNull()
    expect(document.querySelector('[data-part="settings-search-input"]')).toBeNull()
  })

  it('jumps to the section on Enter (E158)', async () => {
    const router = await openSearch()
    const input = document.querySelector<HTMLInputElement>('[data-part="settings-search-input"]')!
    fireEvent.change(input, { target: { value: '外观' } })
    const results = document.querySelector('[data-part="settings-search-results"]')
    expect(results).not.toBeNull()
    const first = results!.querySelector('[data-part="settings-search-result"]')
    expect(first?.getAttribute('data-section')).toBe('appearance')
    fireEvent.keyDown(input, { key: 'Enter' })
    // The jump is the contract; the appearance page's internals belong to its
    // own card.
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/settings/appearance')
    })
    // The jump collapses the field back to the quiet header (R73).
    expect(document.querySelector('[data-part="settings-nav-header"]')).not.toBeNull()
  })

  it('matches the English alias while the UI is zh (E158)', async () => {
    // Load the en bundle once, then return to zh — the alias tier reads the
    // en catalog like Cherry's cross-language matches.
    await changeAppLanguage('en')
    await changeAppLanguage('zh')
    await openSearch()
    const input = document.querySelector<HTMLInputElement>('[data-part="settings-search-input"]')!
    fireEvent.change(input, { target: { value: 'voice' } })
    const results = document.querySelector('[data-part="settings-search-results"]')
    expect(results).not.toBeNull()
    const hit = [...results!.querySelectorAll('[data-part="settings-search-result"]')].find(
      (node) => node.getAttribute('data-section') === 'voice',
    )
    expect(hit?.textContent).toContain('语音')
  })

  it('shows the honest no-results line (E159)', async () => {
    await openSearch()
    const input = document.querySelector<HTMLInputElement>('[data-part="settings-search-input"]')!
    fireEvent.change(input, { target: { value: '不存在的设置' } })
    expect(document.querySelector('[data-part="settings-search-empty"]')?.textContent).toBe('没有匹配的设置')
  })
})
