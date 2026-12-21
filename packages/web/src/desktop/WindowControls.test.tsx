// F7.2 titlebar adaptation: on Windows/Linux the shell draws its own window
// controls through the `windowControl` channel — only when the host reports
// the desktop capability. (The macOS traffic-light corner is the rail top
// row's drag placeholder with specs/web R126 ② / card R9.2, revising the
// R105 title-band corner; the collapsed-rail floating
// handle left with card U14 / R106 — the rail no longer collapses. These
// tests lock that split.)
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { vi as vitestVi } from 'vitest'
import { createAppRouter } from '../app/router.js'
import { initI18n } from '../i18n/index.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import { createFakePlatform } from '../test/fakePlatform.js'
import { WindowControls } from './WindowControls.js'

beforeAll(async () => {
  await initI18n()
})

const REAL_UA = window.navigator.userAgent

function setUA(ua: string): void {
  Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true })
}

beforeEach(() => {
  localStorage.clear()
  setUA(REAL_UA)
})

afterEach(() => {
  cleanup()
  setUA(REAL_UA)
  vitestVi.restoreAllMocks()
})

function controlsPlatform(): ReturnType<typeof createFakePlatform> & {
  controls: { minimize: ReturnType<typeof vi.fn>; maximize: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }
} {
  const controls = {
    minimize: vi.fn(() => Promise.resolve()),
    maximize: vi.fn(() => Promise.resolve()),
    close: vi.fn(() => Promise.resolve()),
  }
  const platform = createFakePlatform({ desktop: true })
  platform.windowControls = vi.fn(() => controls)
  return Object.assign(platform, { controls })
}

describe('WindowControls (F7.2)', () => {
  it('renders minimize/maximize/close on a non-mac desktop and calls the channel', async () => {
    setUA('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36')
    const platform = controlsPlatform()
    render(
      <PlatformProvider platform={platform}>
        <WindowControls />
      </PlatformProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: '最小化' }))
    fireEvent.click(screen.getByRole('button', { name: '最大化' }))
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    await waitFor(() => {
      expect(platform.controls.close).toHaveBeenCalledTimes(1)
    })
    expect(platform.controls.minimize).toHaveBeenCalledTimes(1)
    expect(platform.controls.maximize).toHaveBeenCalledTimes(1)
  })

  it('renders nothing in the browser and on macOS (system traffic lights)', () => {
    const { container, unmount } = render(
      <PlatformProvider platform={createFakePlatform()}>
        <WindowControls />
      </PlatformProvider>,
    )
    expect(container.querySelector('[data-part="window-controls"]')).toBeNull()
    unmount()
    setUA('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15')
    const { container: macContainer } = render(
      <PlatformProvider platform={createFakePlatform({ desktop: true })}>
        <WindowControls />
      </PlatformProvider>,
    )
    expect(macContainer.querySelector('[data-part="window-controls"]')).toBeNull()
  })
})

/** The rail under the real router with an injected desktop platform. */
function renderRailWithPlatform(desktop: boolean, macUA: boolean): void {
  setUA(
    macUA
      ? 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15'
      : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36',
  )
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PlatformProvider platform={createFakePlatform({ desktop })}>
        <RouterProvider router={createAppRouter()} />
      </PlatformProvider>
    </QueryClientProvider>,
  )
}

describe('NavRail titlebar adaptation (F7.2; R126 ②③ for the corner split)', () => {
  it('leaves the traffic-light corner to the rail top row on a macOS desktop (R126 ②③)', async () => {
    renderRailWithPlatform(true, true)
    await screen.findByRole('navigation', { name: '主导航' })
    // R105 (card U13): the rail renders no reserve — the rail top row's drag
    // placeholder is the corner's only occupant.
    expect(document.querySelector('[data-part="traffic-light-inset"]')).toBeNull()
    // R126 ② (card R9.2): the env() fallback counts as a leading reserve —
    // the rail top row is the EMPTY drag block (nothing under the lights).
    const dragRegion = document.querySelector<HTMLElement>('[data-part="rail-drag-region"]')
    expect(dragRegion).not.toBeNull()
    expect(dragRegion?.childElementCount).toBe(0)
    // R126 ③: the band pads past the rail — the 80px env() reserve − 50px
    // rail + the 2px gap (E242) — and renders no avatar (R126 ②).
    const band = document.querySelector<HTMLElement>('[data-part="title-band"]')
    expect(band?.style.paddingLeft).toBe('32px')
    expect(band?.querySelector('button[aria-label="用户头像"]')).toBeNull()
    const nav = screen.getByRole('navigation', { name: '主导航' })
    const bottom = nav.querySelector('[data-part="rail-bottom"]')
    // 2026-12-14 Cherry alignment (card U-A): the avatar is the last item of the bottom group.
    expect(bottom?.lastElementChild?.getAttribute('data-part')).toBe('rail-avatar')
  })

  it('keeps the avatar in the rail top row on Windows desktop and in the browser (no footer avatar)', async () => {
    renderRailWithPlatform(true, false)
    await screen.findByRole('navigation', { name: '主导航' })
    expect(document.querySelector('[data-part="traffic-light-inset"]')).toBeNull()
    // R126 ② (E236 revised; R135 card R10.24: the avatar is the shared
    // profile link): no macOS reserve → no footer avatar; the rail top row
    // carries the avatar and the band renders none.
    expect(document.querySelector('[data-part="rail-avatar"]')).toBeNull()
    expect(document.querySelector('[data-part="rail-top"]')?.querySelector('a[aria-label="用户头像"]')).not.toBeNull()
    const winBand = document.querySelector<HTMLElement>('[data-part="title-band"]')
    expect(winBand?.querySelector('button[aria-label="用户头像"]')).toBeNull()
    cleanup()
    renderRailWithPlatform(false, true)
    await screen.findByRole('navigation', { name: '主导航' })
    expect(document.querySelector('[data-part="traffic-light-inset"]')).toBeNull()
    expect(document.querySelector('[data-part="rail-avatar"]')).toBeNull()
    expect(document.querySelector('[data-part="rail-top"]')).not.toBeNull()
  })
})
