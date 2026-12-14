// Title band acceptance (card U12, specs/web R104; furniture rules R80/R107;
// R115 project slot; R126 ③, card R9.2 — the band sits right of the icon
// rail and pads past it, the corner drag block is gone and the band renders
// no avatar on any host): the band keeps the「‹ 工作」slot and the search
// button. The tab fixtures are gone: no chips, no「＋」, no overflow menu
// and no「打开的标签」toolbar role. Routers are memory-history; no network.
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
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { initI18n } from '../i18n/index.js'
import { PlaceholderPage } from '../pages/PlaceholderPage.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import { createFakePlatform } from '../test/fakePlatform.js'
import { installWindowControlsOverlay } from '../test/windowControlsOverlay.js'
import { resetSidebarWidthStoreForTests, sidebarWidthStore } from '../sidebar/width.js'
import { TitleBand } from './TitleBand.js'

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  localStorage.clear()
  resetSidebarWidthStoreForTests()
})

afterEach(cleanup)

/** Minimal routed backdrop: the band plus one placeholder route. */
async function renderBandAt(path: string, desktop = false): Promise<HTMLElement> {
  const rootRoute = createRootRoute({
    component: () => (
      <div>
        <TitleBand />
        <Outlet />
      </div>
    ),
  })
  const homeRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    component: () => <PlaceholderPage titleKey="page.home.title" />,
  })
  rootRoute.addChildren([homeRoute])
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PlatformProvider platform={createFakePlatform({ desktop })}>
        <RouterProvider
          router={createRouter({ routeTree: rootRoute, history: createMemoryHistory({ initialEntries: [path] }) })}
        />
      </PlatformProvider>
    </QueryClientProvider>,
  )
  await screen.findByTestId('title-band')
  return document.querySelector<HTMLElement>('[data-part="title-band"]')!
}

describe('TitleBand (R104, card U12)', () => {
  it('renders the search button, no avatar and no tab fixtures (R126 ②: the avatar lives in the rail)', async () => {
    await renderBandAt('/')
    // R126 ② (E235/E236 revised): the band never renders an avatar — the
    // icon rail owns it (rail top row, or the footer avatar on a macOS
    // desktop with a leading reserve).
    expect(screen.queryByRole('button', { name: '用户头像' })).toBeNull()
    expect(screen.getByRole('button', { name: '搜索' })).toBeTruthy()
    // The retired tab fixtures never render again.
    expect(screen.queryByRole('button', { name: '新建会话' })).toBeNull()
    expect(screen.queryByRole('button', { name: '更多标签' })).toBeNull()
    expect(screen.queryByRole('button', { name: '首页' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^关闭 / })).toBeNull()
    // No toolbar role: the band is a plain header, not the old tab toolbar.
    expect(screen.queryByRole('toolbar')).toBeNull()
    // No tab dots and no tab chips anywhere in the band.
    expect(document.querySelector('[data-part="tab-dot"]')).toBeNull()
    expect(document.querySelector('[data-tab-id]')).toBeNull()
  })

  it('renders the「‹ 工作」slot on chat routes, tracking the shared width store', async () => {
    sidebarWidthStore.setWidth(240)
    const band = await renderBandAt('/')
    const slot = screen.getByRole('button', { name: '工作' })
    expect(slot.getAttribute('data-part')).toBe('work-slot')
    expect(slot.getAttribute('disabled')).not.toBeNull()
    expect(slot.style.width).toBe('240px')
    expect(band.contains(slot)).toBe(true)
  })

  it('renders no 工作 slot outside the chat routes', async () => {
    // /store is not a chat route: the column (and the slot above it) is not
    // on screen — the slot stays chat-only like R80 defined it.
    const rootRoute = createRootRoute({
      component: () => (
        <div>
          <TitleBand />
          <Outlet />
        </div>
      ),
    })
    const storeRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: '/store',
      component: () => <PlaceholderPage titleKey="page.store.title" />,
    })
    rootRoute.addChildren([storeRoute])
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PlatformProvider platform={createFakePlatform({ desktop: false })}>
          <RouterProvider
            router={createRouter({ routeTree: rootRoute, history: createMemoryHistory({ initialEntries: ['/store'] }) })}
          />
        </PlatformProvider>
      </QueryClientProvider>,
    )
    await screen.findByTestId('title-band')
    expect(screen.queryByRole('button', { name: '工作' })).toBeNull()
  })
})

// Specs/web R126 ③ (card R9.2, revising R122's band-over-corner geometry;
// S-20 R22 geometry): on a macOS desktop the band's leading pad is the
// measured reserve minus the icon rail plus the 2px gap (bandLeadingPadPx) —
// the `env()` fallback on hosts without the overlay API (jsdom) counts as the
// 80px reserve — and the R26 corner drag block is gone (the rail top row owns
// the corner). The avatar is out of the band on EVERY host (R126 ②) and the
// project slot keeps the list column's right edge: column width − the band's
// pad (E235 revised). On a frameless Windows/Linux desktop the trailing inset
// clears the self-drawn WindowControls; the browser reserves nothing.
const REAL_UA = window.navigator.userAgent
const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15'
const WIN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36'

function setUA(ua: string): void {
  Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true })
}

describe('TitleBand desktop chrome insets (R126 ③, card R9.2)', () => {
  const overlayHandles: Array<ReturnType<typeof installWindowControlsOverlay>> = []

  afterEach(() => {
    for (const handle of overlayHandles.splice(0)) handle.remove()
    cleanup()
    setUA(REAL_UA)
  })

  it('pads the env() fallback past the rail and keeps the avatar OUT of the band on macOS without the overlay API', async () => {
    setUA(MAC_UA)
    const band = await renderBandAt('/', true)
    // R126 ③ (E242): the env() fallback counts as the 80px reserve —
    // 80 − 50 + 2 = 32px, set inline by bandLeadingPadPx.
    expect(band.style.paddingLeft).toBe('32px')
    // R126 ③: the corner block is gone — the rail top row's drag placeholder
    // owns the window's top-left corner now.
    expect(band.querySelector('[data-part="title-band-drag-region"]')).toBeNull()
    // R126 ②: the fallback counts as a leading reserve, so the avatar stays
    // out of the band on every host.
    expect(band.querySelector('button[aria-label="用户头像"]')).toBeNull()
  })

  it('pads past the lights and the rail, keeping the slot on the column edge (E235 revised)', async () => {
    setUA(MAC_UA)
    overlayHandles.push(
      installWindowControlsOverlay({
        visible: true,
        rect: { x: 88, width: window.innerWidth - 88, height: 40 },
      }),
    )
    sidebarWidthStore.setWidth(250)
    const band = await renderBandAt('/', true)
    // R126 ③ (E241 ②/E242): the band starts right of the rail, so the pad is
    // 88 − 50 + 2 = 40px — the band's first content stays 2px clear of the
    // lights' right edge.
    expect(band.style.paddingLeft).toBe('40px')
    expect(band.querySelector('[data-part="title-band-drag-region"]')).toBeNull()
    expect(band.querySelector('button[aria-label="用户头像"]')).toBeNull()
    // R126 ③: the slot keeps the column's right edge — 250 − 40 = 210
    // (E235 revised; was 250 + 50 − 88 = 212 when the band crossed the rail).
    const slot = band.querySelector<HTMLElement>('[data-part="work-slot"]')
    expect(slot).not.toBeNull()
    const cluster = slot!.parentElement
    expect(cluster).not.toBeNull()
    expect(cluster!.firstElementChild).toBe(slot)
    expect(parseFloat(slot!.style.width)).toBe(250 - 40)
  })

  it('drops the pad in native fullscreen; the avatar goes to the rail, never the band (E237 revised)', async () => {
    setUA(MAC_UA)
    const overlay = installWindowControlsOverlay({
      visible: true,
      rect: { x: 88, width: window.innerWidth - 88, height: 40 },
    })
    overlayHandles.push(overlay)
    sidebarWidthStore.setWidth(250)
    const band = await renderBandAt('/', true)
    expect(band.style.paddingLeft).toBe('40px')
    // E237 (R126 ③ revised): macOS native fullscreen hides the traffic
    // lights — no inline left padding, no drag region, the slot width returns
    // to the store width. The avatar does NOT return to the band: it moves to
    // the rail top row (E237 revised), which this band-only backdrop does not
    // render.
    overlay.set({ visible: false, rect: { x: 0, width: window.innerWidth, height: 40 } })
    await screen.findByTestId('title-band')
    expect(band.style.paddingLeft).toBe('')
    expect(band.querySelector('[data-part="title-band-drag-region"]')).toBeNull()
    expect(band.querySelector('button[aria-label="用户头像"]')).toBeNull()
    const slot = band.querySelector<HTMLElement>('[data-part="work-slot"]')
    expect(slot).not.toBeNull()
    expect(parseFloat(slot!.style.width)).toBe(250)
  })

  it('reserves nothing in the browser (no avatar, plain slot width, E235 revised)', async () => {
    setUA(MAC_UA)
    sidebarWidthStore.setWidth(250)
    const band = await renderBandAt('/', false)
    expect(band.style.paddingLeft).toBe('')
    expect(band.style.paddingRight).toBe('')
    expect(band.querySelector('[data-part="title-band-drag-region"]')).toBeNull()
    // E235 revised / R126 ②: the band has no avatar in the browser either,
    // and the slot is the plain column width.
    expect(band.querySelector('button[aria-label="用户头像"]')).toBeNull()
    const slot = band.querySelector<HTMLElement>('[data-part="work-slot"]')
    expect(slot).not.toBeNull()
    expect(parseFloat(slot!.style.width)).toBe(250)
  })

  it('reserves the window-controls trailing inset on Windows (no avatar, E235 revised)', async () => {
    setUA(WIN_UA)
    sidebarWidthStore.setWidth(250)
    const band = await renderBandAt('/', true)
    expect(band.style.paddingRight).toBe('132px')
    expect(band.style.paddingLeft).toBe('')
    expect(band.querySelector('[data-part="title-band-drag-region"]')).toBeNull()
    // E235 revised: no leading reserve on Windows, but the avatar still is
    // not in the band — it lives in the rail top row (R126 ②).
    expect(band.querySelector('button[aria-label="用户头像"]')).toBeNull()
  })
})

// Specs/web R107 (card U15, user defects on the real desktop shell): the
// band is ONE continuous strip (no internal vertical divider — the reference
// band chat-01-main.png has none), and on a desktop shell the WHOLE band is
// the window drag region with no-drag on the interactive children plus
// double-click = maximize/restore through the existing windowControl
// channel; the plain browser stays inert.
describe('TitleBand one-strip and drag contract (R107, card U15)', () => {
  afterEach(() => {
    cleanup()
    setUA(REAL_UA)
  })

  /** Renders the band at '/' under an injected platform (routed backdrop). */
  function renderBandWithPlatform(platform: ReturnType<typeof createFakePlatform>): void {
    const rootRoute = createRootRoute({
      component: () => (
        <div>
          <TitleBand />
          <Outlet />
        </div>
      ),
    })
    rootRoute.addChildren([
      createRoute({ getParentRoute: () => rootRoute, path: '/', component: () => <PlaceholderPage titleKey="page.home.title" /> }),
    ])
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PlatformProvider platform={platform}>
          <RouterProvider router={createRouter({ routeTree: rootRoute, history: createMemoryHistory({ initialEntries: ['/'] }) })} />
        </PlatformProvider>
      </QueryClientProvider>,
    )
  }

  /**
   * jsdom keeps the camelCase vendor property in the inline style (it only
   * fails to serialize it to cssText), so the drag contract is readable back
   * off the element. Narrowed declaration: no `any`.
   */
  function appRegionOf(element: HTMLElement): string | undefined {
    return (element.style as CSSStyleDeclaration & { WebkitAppRegion?: string }).WebkitAppRegion
  }

  /** Platform whose windowControls().maximize is a recording spy. */
  function platformWithControlsSpy(desktop: boolean) {
    const platform = createFakePlatform({ desktop })
    const maximize = vi.fn(() => Promise.resolve())
    platform.windowControls = vi.fn(() => ({ minimize: vi.fn(() => Promise.resolve()), maximize, close: vi.fn(() => Promise.resolve()) }))
    return Object.assign(platform, { maximize })
  }

  it('carries no vertical divider inside the band (one continuous strip)', async () => {
    sidebarWidthStore.setWidth(210)
    const band = await renderBandAt('/')
    // The old left cluster drew `border-r …` between the avatar/工作 slots
    // and the empty middle — that line crossed the band on the real shell.
    for (const element of band.querySelectorAll<HTMLElement>('*')) {
      expect(element.className).not.toContain('border-r')
    }
  })

  it('applies the whole-band drag style and no-drag children on a desktop (macOS)', async () => {
    setUA(MAC_UA)
    const platform = platformWithControlsSpy(true)
    renderBandWithPlatform(platform)
    const band = await screen.findByTestId('title-band')
    // jsdom keeps the camelCase app-region property (it just cannot
    // serialize it) — the styles come from desktopChrome's unit-locked
    // builders, so the element itself proves the wiring.
    // The band element itself drags (R107). R126 ③: the R26 corner block is
    // gone — the rail top row is the corner's drag region, the band is the
    // strip right of the rail.
    expect(appRegionOf(band)).toBe('drag')
    expect(band.querySelector<HTMLElement>('[data-part="title-band-drag-region"]')).toBeNull()
    // R126 ②: the avatar is out of the band on every host. The bare preview
    // renders the disabled placeholder slot (inert, no no-drag style by
    // design); the interactive child that stays is the search button.
    expect(band.querySelector('button[aria-label="用户头像"]')).toBeNull()
    const search = screen.getByRole('button', { name: '搜索' })
    expect(appRegionOf(search)).toBe('no-drag')
  })

  it('stays inert in the browser: no drag style, no window action', async () => {
    const platform = platformWithControlsSpy(false)
    renderBandWithPlatform(platform)
    const band = await screen.findByTestId('title-band')
    expect(appRegionOf(band)).toBeUndefined()
    fireEvent.dblClick(band)
    expect(platform.windowControls).not.toHaveBeenCalled()
    // R126 ②: no avatar in the band in the browser either — the rail top row
    // owns it.
    expect(band.querySelector('button[aria-label="用户头像"]')).toBeNull()
  })

  it('maximizes/restores on double click on the empty band area (desktop)', async () => {
    setUA(MAC_UA)
    const platform = platformWithControlsSpy(true)
    renderBandWithPlatform(platform)
    const band = await screen.findByTestId('title-band')
    // Empty band surface (the header itself is the event target).
    fireEvent.dblClick(band)
    expect(platform.windowControls).toHaveBeenCalledTimes(1)
    expect(platform.maximize).toHaveBeenCalledTimes(1)
  })

  it('does not maximize when double clicking the band buttons (desktop)', async () => {
    setUA(MAC_UA)
    const platform = platformWithControlsSpy(true)
    renderBandWithPlatform(platform)
    await screen.findByTestId('title-band')
    // R122 ③: the avatar is not in the band on a macOS desktop — the
    // interactive children here are the project slot and the search button.
    fireEvent.dblClick(screen.getByRole('button', { name: '工作' }))
    fireEvent.dblClick(screen.getByRole('button', { name: '搜索' }))
    expect(platform.maximize).not.toHaveBeenCalled()
  })
})
