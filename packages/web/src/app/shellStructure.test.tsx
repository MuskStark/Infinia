// E241 (specs/web R126 ①②④, card R9.2): the main window frame is the
// Cherry-style two-column shell — left column (rail top row + icon rail) and
// right column (title band + inset area + the rounded content panel) — with
// the avatar living in the rail on every host (R126 ②). The browser form is
// verifiable in jsdom; the real traffic lights are accepted on the machine by
// scripts/check-window-chrome.mjs (specs/desktop E21). The macOS-desktop and
// native-fullscreen sections reuse the R7.1 simulation (macOS user agent +
// the fake window-controls overlay from test/).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { ToastHost } from '@infinia/v2-ui'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { ApiProvider } from '../chat/session/api.js'
import { initI18n } from '../i18n/index.js'
import { createFakeApi, jsonResponse } from '../test/chatHarness.js'
import { chatWorld, makeSession } from '../test/chatWorld.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import { createFakePlatform } from '../test/fakePlatform.js'
import { installWindowControlsOverlay } from '../test/windowControlsOverlay.js'
import { resetSidebarWidthStoreForTests, sidebarWidthStore } from '../sidebar/width.js'
import { createTestRouter } from './router.js'

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  localStorage.clear()
  resetSidebarWidthStoreForTests()
})

afterEach(cleanup)

const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15'
const REAL_UA = window.navigator.userAgent

function setUA(ua: string): void {
  Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true })
}

function restoreUA(): void {
  setUA(REAL_UA)
}

afterEach(restoreUA)

function shellOf(): HTMLElement {
  const shell = document.querySelector<HTMLElement>('.app-shell')
  if (shell === null) throw new Error('the app shell did not render')
  return shell
}

describe('E241 browser form (R126 ①②④)', () => {
  it('splits the shell into the left rail column and the right banded column with the rounded panel', async () => {
    // No bridge. The /store route still mounts the shell and the route root
    // inside the panel; since card R10.22 the page is real and needs an Api
    // (the fake answers its three reads), and the page title is 插件.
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
          <PlatformProvider platform={createFakePlatform({ desktop: false })}>
            <ToastHost labels={{ close: '关闭' }}>
              <RouterProvider router={createTestRouter(['/store'])} />
            </ToastHost>
          </PlatformProvider>
        </ApiProvider>
      </QueryClientProvider>,
    )
    await screen.findByRole('heading', { name: '插件' })
    const shell = shellOf()

    // ① horizontal root on the sidebar colour — never the old column stack.
    expect(shell.className).toContain('flex')
    expect(shell.className).toContain('overflow-hidden')
    expect(shell.className).not.toContain('flex-col')
    expect(shell.className).toContain('bg-[color:var(--sidebar)]')
    // ① exactly two container children: left column + right column.
    const children = Array.from(shell.children)
    expect(children).toHaveLength(2)
    const left = children[0]
    const right = children[1]
    if (!(left instanceof HTMLElement) || !(right instanceof HTMLElement)) {
      throw new Error('shell-left/shell-right are not elements')
    }
    expect(left.getAttribute('data-part')).toBe('shell-left')
    expect(right.getAttribute('data-part')).toBe('shell-right')

    // ② the left column leads with the 44px rail top row and the avatar
    // (no traffic-light reserve in the browser). R135 (card R10.24): the
    // avatar is the shared profile link, no longer a button.
    const railTop = left.firstElementChild
    expect(railTop?.getAttribute('data-part')).toBe('rail-top')
    expect(railTop?.className).toContain('h-11')
    expect(railTop?.querySelectorAll('a')).toHaveLength(1)
    expect(railTop?.querySelector('a')?.getAttribute('aria-label')).toBe('用户头像')
    expect(railTop?.querySelector('a')?.getAttribute('data-part')).toBe('rail-top-avatar')

    // ① the icon rail closes the left column: full height, no right border,
    // no background of its own (it inherits the sidebar colour).
    const rail = left.lastElementChild
    expect(rail?.tagName).toBe('NAV')
    expect(rail?.className).toContain('w-[50px]')
    expect(rail?.className).not.toContain('border-r')
    expect(rail?.className).not.toContain('bg-[color:var(--bg-subtle)]')

    // ③ the title band heads the right column: band height, no bottom
    // border, and NO inline left padding in the browser (not a px value).
    const band = right.firstElementChild
    if (!(band instanceof HTMLElement)) throw new Error('the title band did not render')
    expect(band.getAttribute('data-part')).toBe('title-band')
    expect(band.className).toContain('h-[var(--tabbar-h)]')
    expect(band.className).not.toContain('border-b')
    expect(band.style.paddingLeft).not.toMatch(/px$/)
    expect(band.style.paddingLeft).toBe('')

    // ② the band renders no avatar on any host any more (R126 ②).
    expect(band?.querySelector('button[aria-label="用户头像"]')).toBeNull()

    // ④ the inset area (right + bottom --shell-inset) wraps the rounded
    // 12px panel with the hairline border, and the route root renders
    // inside the panel.
    const inset = right.querySelector<HTMLElement>('[data-part="shell-inset"]')
    expect(inset).not.toBeNull()
    expect(inset?.className).toContain('pr-[var(--shell-inset)]')
    expect(inset?.className).toContain('pb-[var(--shell-inset)]')
    const panel = inset?.querySelector<HTMLElement>('main[data-part="shell-panel"]')
    expect(panel).not.toBeNull()
    expect(panel?.className).toContain('rounded-[12px]')
    expect(panel?.className).toContain('border-[0.5px]')
    expect(panel?.className).toContain('overflow-hidden')
    expect(panel?.className).toContain('flex-col')
    // R118/E227: the route root is the page's own scroll container.
    expect(panel?.querySelector('[data-part="page-scroll"]')).not.toBeNull()
  })
})

/** Session route under the provider stack with a desktop platform injected. */
function renderSessionRoute(desktop: boolean): void {
  const empty = makeSession({ id: 's_empty', title: '' })
  const world = chatWorld({ sessions: [empty], detail: empty })
  const { api } = createFakeApi(world.handler)
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ApiProvider api={api}>
        <PlatformProvider platform={createFakePlatform({ desktop })}>
          <ToastHost labels={{ close: '关闭' }}>
            <RouterProvider router={createTestRouter(['/sessions/s_empty'])} />
          </ToastHost>
        </PlatformProvider>
      </ApiProvider>
    </QueryClientProvider>,
  )
}

describe('E241 macOS desktop form (R126 ②③, 88px reserve)', () => {
  const overlayHandles: Array<ReturnType<typeof installWindowControlsOverlay>> = []

  afterEach(() => {
    for (const handle of overlayHandles.splice(0)) handle.remove()
  })

  it('hands the top-left corner to the empty drag block and pads the band past the rail', async () => {
    setUA(MAC_UA)
    overlayHandles.push(
      installWindowControlsOverlay({
        visible: true,
        rect: { x: 88, width: window.innerWidth - 88, height: 40 },
      }),
    )
    sidebarWidthStore.setWidth(250)
    renderSessionRoute(true)
    await screen.findByTestId('title-band')
    const left = shellOf().querySelector('[data-part="shell-left"]')

    // ② with a leading reserve the top row is the empty traffic-light drag
    // placeholder — no children at all (E241 via check-window-chrome's
    // `[data-part$="-drag-region"]` exemption).
    const dragRegion = left?.firstElementChild
    expect(dragRegion?.getAttribute('data-part')).toBe('rail-drag-region')
    expect(dragRegion?.className).toContain('h-11')
    expect(dragRegion?.childElementCount).toBe(0)

    // R122 ③ unchanged: the avatar sits in the rail bottom group (last since the
    // 2026-12-14 Cherry alignment, card U-A).
    const bottom = document.querySelector('[data-part="rail-bottom"]')
    expect(bottom?.lastElementChild?.getAttribute('data-part')).toBe('rail-avatar')

    // ③ the band pads past the rail: 88 − 50 + 2 = 40px (bandLeadingPadPx).
    const band = document.querySelector<HTMLElement>('[data-part="title-band"]')
    expect(band?.style.paddingLeft).toBe('40px')
    // The old corner block is gone — the rail top row owns the corner now.
    expect(document.querySelector('[data-part="title-band-drag-region"]')).toBeNull()

    // ③ the project slot keeps the list column's right edge: 250 − 40 = 210.
    const slot = document.querySelector<HTMLElement>('[data-part="work-slot"]')
    expect(slot).not.toBeNull()
    expect(parseFloat(slot!.style.width)).toBe(210)
  })

  it('returns the avatar to the rail top row and drops the pad in native fullscreen', async () => {
    setUA(MAC_UA)
    const overlay = installWindowControlsOverlay({
      visible: true,
      rect: { x: 88, width: window.innerWidth - 88, height: 40 },
    })
    overlayHandles.push(overlay)
    sidebarWidthStore.setWidth(250)
    renderSessionRoute(true)
    await screen.findByTestId('title-band')

    // macOS native fullscreen hides the lights — the overlay reports
    // invisible and the geometry change re-renders the shell.
    overlay.set({ visible: false, rect: { x: 0, width: window.innerWidth, height: 40 } })
    await waitFor(() => {
      expect(shellOf().querySelector('[data-part="shell-left"]')?.firstElementChild?.getAttribute('data-part')).toBe(
        'rail-top',
      )
    })

    // ② the avatar is back in the rail top row (never the band, E236/E237
    // revised; the R135 shared avatar link).
    const left = shellOf().querySelector('[data-part="shell-left"]')
    const railTop = left?.firstElementChild
    expect(railTop?.getAttribute('data-part')).toBe('rail-top')
    expect(railTop?.querySelector('a[aria-label="用户头像"]')).not.toBeNull()
    expect(document.querySelector('[data-part="rail-avatar"]')).toBeNull()

    // ③ E241: the band's left padding resolves to 0px — the inline style is
    // unset (no reserve, E237 revised) and the computed value is the 0px.
    const band = document.querySelector<HTMLElement>('[data-part="title-band"]')
    expect(band?.style.paddingLeft).toBe('')
    expect(getComputedStyle(band!).paddingLeft).toBe('0px')

    // ③ the project slot is the plain column width again.
    const slot = document.querySelector<HTMLElement>('[data-part="work-slot"]')
    expect(slot).not.toBeNull()
    expect(parseFloat(slot!.style.width)).toBe(250)
  })
})
