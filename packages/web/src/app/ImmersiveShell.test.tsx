// Immersive builder shell acceptance (specs/ui-workflow R41, example E26):
// the builder route `/workflows/:id/builder` renders WITHOUT the app shell —
// no nav rail, no title band, no workflow list column; the canvas fills the
// window and the builder toolbar is the window's first row (specs/web R122:
// on macOS its left end clears the traffic lights, on Windows/Linux its
// right end clears the self-drawn controls, the whole row drags and the
// button groups opt out). ⌘K still opens the command palette on the canvas,
// and every other route keeps the normal two-column shell. The loading and
// failed reads keep the same bare first row with the way back (R41), and
// mounting the page remembers the workflow for the「工作流」entry (R40).
//
// The macOS-desktop geometry reuses the R7.1 simulation from the TitleBand
// tests (macOS user agent + the fake window-controls overlay). The real
// traffic lights are accepted on the machine by scripts/check-window-chrome.mjs
// (specs/desktop E21) — jsdom only proves the wiring.
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiProvider } from '../chat/session/api.js'
import { installPaletteDomStubs } from '../command/harness.js'
import { resetCommandPaletteStoreForTests } from '../command/paletteStore.js'
import {
  TRAFFIC_LIGHT_RESERVE_PX,
  WINDOW_CONTROLS_WIDTH_PX,
  leadingReserveOf,
  tabStripInsetsOf,
} from '../desktop/desktopChrome.js'
import { initI18n } from '../i18n/index.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import { resetSidebarWidthStoreForTests } from '../sidebar/width.js'
import { createFakeApi, jsonResponse, type FetchHandler } from '../test/chatHarness.js'
import { createFakePlatform } from '../test/fakePlatform.js'
import { installWindowControlsOverlay } from '../test/windowControlsOverlay.js'
import { BuilderLoadState, BuilderToolbar } from '../workflow/builder/BuilderToolbar.js'
import { LAST_OPENED_KEY } from '../workflow/lastOpened.js'
import { AppShell, isImmersiveRoute } from './shell.js'

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  localStorage.clear()
  resetSidebarWidthStoreForTests()
  resetCommandPaletteStoreForTests()
  // jsdom lacks the DOM APIs the cmdk/Radix dialog layer touches (same
  // stubs the palette tests install).
  installPaletteDomStubs()
})

afterEach(cleanup)

/** The palette's open state is a module store: close it between tests. */
afterEach(resetCommandPaletteStoreForTests)

// The desktop-chrome simulation from TitleBand.test.tsx: a macOS/mac-like
// user agent turns `useDesktopChrome`'s OS split to macOS; the fake
// window-controls overlay feeds the measured traffic-light geometry.
const REAL_UA = window.navigator.userAgent
const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15'
const WIN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36'

/**
 * The first-row's interactive-group gap (BuilderToolbar keeps it private):
 * the corner reserve clears the system controls, the gap keeps the first
 * button clear of the reserve's edge.
 */
const FIRST_ROW_GROUP_GAP_PX = 12

function setUA(ua: string): void {
  Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true })
}

afterEach(() => {
  setUA(REAL_UA)
})

const overlayHandles: Array<ReturnType<typeof installWindowControlsOverlay>> = []

afterEach(() => {
  for (const handle of overlayHandles.splice(0)) handle.remove()
})

/**
 * jsdom keeps the camelCase app-region property in the inline style (it only
 * fails to serialize it to cssText) — the same narrowed declaration as
 * TitleBand.test.tsx, no `any`.
 */
function appRegionOf(element: HTMLElement): string | undefined {
  return (element.style as CSSStyleDeclaration & { WebkitAppRegion?: string }).WebkitAppRegion
}

/** Every mount answers nothing: the shell's boot settings read fails silently. */
const notFoundHandler: FetchHandler = (request) =>
  jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })

/** The route content behind the shell layout: one probe per tested route. */
function BuilderProbe(): ReactNode {
  return <div data-part="probe">canvas</div>
}

function ListProbe(): ReactNode {
  return <div data-part="probe">list</div>
}

/**
 * The same tree shape the app builds (router.tsx): the root hosts the
 * pathless `shell` layout whose component IS the AppShell, and the two
 * routes under it render small probes instead of the real pages.
 */
function shellRouterAt(initialPath: string) {
  const rootRoute = createRootRoute()
  const shellLayoutRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: 'shell',
    component: AppShell,
  })
  const builderRoute = createRoute({
    getParentRoute: () => shellLayoutRoute,
    path: '/workflows/$id/builder',
    component: BuilderProbe,
  })
  const listRoute = createRoute({
    getParentRoute: () => shellLayoutRoute,
    path: '/workflows',
    component: ListProbe,
  })
  shellLayoutRoute.addChildren([builderRoute, listRoute])
  rootRoute.addChildren([shellLayoutRoute])
  return createRouter({ routeTree: rootRoute, history: createMemoryHistory({ initialEntries: [initialPath] }) })
}

/** The provider stack the shell tests mount with (shellStructure.test.tsx). */
function renderShellAt(path: string, desktop = false): void {
  const { api } = createFakeApi(notFoundHandler)
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ApiProvider api={api}>
        <PlatformProvider platform={createFakePlatform({ desktop })}>
          <ToastHost labels={{ close: '关闭' }}>
            <DialogHost>
              <RouterProvider router={shellRouterAt(path)} />
            </DialogHost>
          </ToastHost>
        </PlatformProvider>
      </ApiProvider>
    </QueryClientProvider>,
  )
}

describe('isImmersiveRoute (ui-workflow R41)', () => {
  it('is true exactly on the builder route /workflows/:id/builder', () => {
    expect(isImmersiveRoute('/workflows/w_1/builder')).toBe(true)
    // Every other route keeps the normal two-column shell — including the
    // list itself, the run panel, a deeper builder path and empty segments.
    for (const path of [
      '/workflows',
      '/workflows/w_1',
      '/flow',
      '/workflows/w_1/builder/extra',
      '/',
      '/workflows//builder',
      '/settings/general',
    ]) {
      expect(isImmersiveRoute(path)).toBe(false)
    }
  })
})

describe('AppShell on the builder route (R41 / E26)', () => {
  it('renders the bare immersive shell: the route fills the window, no rail, no title band, no panel', async () => {
    renderShellAt('/workflows/w_1/builder')
    // The route content mounts directly under the immersive root…
    const probe = await screen.findByText('canvas')
    const immersive = document.querySelector<HTMLElement>('[data-part="app-immersive"]')
    expect(immersive).not.toBeNull()
    expect(immersive?.contains(probe)).toBe(true)
    // …and NONE of the two-column shell's furniture is in the window: no
    // rail column (shell-left), no banded column, no title band, no inset
    // area or rounded panel, no rail top row.
    expect(document.querySelector('[data-part="shell-left"]')).toBeNull()
    expect(document.querySelector('[data-part="shell-right"]')).toBeNull()
    expect(document.querySelector('[data-part="title-band"]')).toBeNull()
    expect(document.querySelector('[data-part="shell-inset"]')).toBeNull()
    expect(document.querySelector('[data-part="shell-panel"]')).toBeNull()
    expect(document.querySelector('[data-part="rail-top"]')).toBeNull()
    // The band's search button (the only interactive band furniture) is gone
    // with the band itself.
    expect(screen.queryByRole('button', { name: '搜索' })).toBeNull()
  })

  it('keeps ⌘K working: the command palette opens on the immersive canvas (E26)', async () => {
    setUA(MAC_UA)
    renderShellAt('/workflows/w_1/builder')
    await screen.findByText('canvas')
    // E26: ⌘K 仍能打开命令面板. The palette and the guard stay mounted in the
    // bare shell exactly as on normal routes (the guard renders null until a
    // route change with unsaved changes — see NavigationGuard.test.tsx).
    fireEvent.keyDown(document, { key: 'k', metaKey: true })
    expect(await screen.findByRole('dialog')).not.toBeNull()
  })
})

describe('AppShell on the list route keeps the normal shell (R41)', () => {
  it('renders shell-left, the title band and the rounded panel, and no immersive root', async () => {
    renderShellAt('/workflows')
    await screen.findByText('list')
    expect(document.querySelector('[data-part="app-immersive"]')).toBeNull()
    expect(document.querySelector('[data-part="shell-left"]')).not.toBeNull()
    expect(document.querySelector('[data-part="shell-right"]')).not.toBeNull()
    expect(document.querySelector('[data-part="title-band"]')).not.toBeNull()
    expect(document.querySelector('[data-part="shell-panel"]')).not.toBeNull()
    expect(screen.getByRole('button', { name: '搜索' })).toBeTruthy()
  })
})

// The immersive builder renders no app shell, so the toolbar header IS the
// window's first row (R41, specs/web R122): it drags the frameless window,
// its leading end clears the measured traffic lights (plus a 12px gap) and
// its trailing end clears the self-drawn controls on Windows/Linux; the two
// interactive button groups opt out of the drag. The browser has no corner.
describe('BuilderToolbar first-row insets (R41 / specs/web R122)', () => {
  /** Renders the toolbar under an injected platform and returns its header. */
  function renderToolbar(desktop: boolean): HTMLElement {
    render(
      <PlatformProvider platform={createFakePlatform({ desktop })}>
        <BuilderToolbar
          name="部署流程"
          nodeCount={3}
          dirty={false}
          saving={false}
          panel="none"
          runActive={false}
          canTestRun
          onBack={vi.fn()}
          onToggleRuns={vi.fn()}
          onOpenSettings={vi.fn()}
          onSave={vi.fn()}
          onTestRun={vi.fn()}
          onCancelRun={vi.fn()}
        />
      </PlatformProvider>,
    )
    const header = document.querySelector<HTMLElement>('[data-part="builder-toolbar"]')
    if (header === null) throw new Error('the builder toolbar did not render')
    return header
  }

  it('reserves nothing in the browser: no inline leading or trailing padding', () => {
    const header = renderToolbar(false)
    expect(header.style.paddingLeft).toBe('')
    expect(header.style.paddingRight).toBe('')
  })

  it('clears the measured traffic lights on macOS: calc(<leading> + 12px)', () => {
    setUA(MAC_UA)
    const rect = { x: 88, width: window.innerWidth - 88, height: 40 }
    overlayHandles.push(installWindowControlsOverlay({ visible: true, rect }))
    const header = renderToolbar(true)
    // The expected leading is derived with desktopChrome's own helper from
    // the same geometry the hook reads (the 88px measured reserve, floored
    // at the spec's 80px minimum); the toolbar adds its 12px group gap
    // before the first button.
    const reservePx = Math.max(window.innerWidth - rect.width, TRAFFIC_LIGHT_RESERVE_PX)
    expect(
      leadingReserveOf({
        desktop: true,
        macLike: true,
        macControls: { kind: 'leading', width: reservePx, height: rect.height },
      }),
    ).toBe(`${reservePx}px`)
    // jsdom folds the calc sum when it serialises the inline style — the
    // written `calc(88px + 12px)` reads back folded (same jsdom caveat as
    // the app-region property above).
    expect(header.style.paddingLeft).toBe(`calc(${reservePx + FIRST_ROW_GROUP_GAP_PX}px)`)
    // macOS has no trailing self-drawn controls: the right end stays clear.
    expect(header.style.paddingRight).toBe('')
    // The whole first row drags the frameless window (R41 via R107's
    // whole-band contract, jsdom keeps the property but not its cssText).
    expect(appRegionOf(header)).toBe('drag')
    // The two interactive groups opt out so their clicks keep working.
    const groups = Array.from(header.children).filter((child): child is HTMLElement => child instanceof HTMLSpanElement)
    expect(groups).toHaveLength(2)
    for (const group of groups) {
      expect(appRegionOf(group)).toBe('no-drag')
    }
  })

  it('falls back to the env() reserve on macOS hosts without the overlay API (jsdom)', () => {
    setUA(MAC_UA)
    const header = renderToolbar(true)
    // The env() fallback counts as the spec's 80px reserve (R122 ①), again
    // through the module's own helper rather than a hardcoded number.
    const leading = leadingReserveOf({ desktop: true, macLike: true, macControls: { kind: 'unsupported' } })
    expect(leading).toBe(`env(titlebar-area-x, ${TRAFFIC_LIGHT_RESERVE_PX}px)`)
    expect(header.style.paddingLeft).toBe(`calc(${leading} + 12px)`)
    expect(header.style.paddingRight).toBe('')
  })

  it('clears the self-drawn window controls on Windows/Linux: calc(132px + 12px)', () => {
    setUA(WIN_UA)
    const header = renderToolbar(true)
    const insets = tabStripInsetsOf({ desktop: true, macLike: false, macControls: { kind: 'unsupported' } })
    expect(insets.trailing).toBe(`${WINDOW_CONTROLS_WIDTH_PX}px`)
    // jsdom folds the calc sum when it serialises the inline style (see the
    // macOS case above).
    expect(header.style.paddingRight).toBe(`calc(${WINDOW_CONTROLS_WIDTH_PX + FIRST_ROW_GROUP_GAP_PX}px)`)
    expect(header.style.paddingLeft).toBe('')
  })
})

// Loading and failed reads keep the bare first row with the way back — the
// user is never trapped on the canvas without the shell (R41) — over a
// centred state line; a failed read offers the retry. Mounting the shell
// remembers the workflow for the「工作流」entry (R40, lastOpened.ts).
describe('BuilderLoadState (R41 / R40)', () => {
  it('loading state: back row over a centred loading line, and the workflow is remembered', async () => {
    localStorage.clear()
    const onBack = vi.fn()
    render(<BuilderLoadState workflowId="w_9" onBack={onBack} message="读取中…" />)
    // The bare first row + the centred line; no error box without a retry.
    expect(document.querySelector('[data-page="workflow-builder"]')).not.toBeNull()
    expect(document.querySelector('[data-part="builder-toolbar"]')).not.toBeNull()
    expect(document.querySelector('[data-part="builder-back"]')).not.toBeNull()
    expect(document.querySelector('[data-part="builder-stage"]')).not.toBeNull()
    expect(document.querySelector('[data-part="builder-loading"]')).not.toBeNull()
    expect(document.querySelector('[data-part="builder-error"]')).toBeNull()
    // R40: the mount remembers the id for the「工作流」entry.
    await waitFor(() => expect(localStorage.getItem(LAST_OPENED_KEY)).toBe('w_9'))
    // The back arrow leaves the canvas.
    const back = document.querySelector<HTMLElement>('[data-part="builder-back"]')
    if (back === null) throw new Error('the back button did not render')
    fireEvent.click(back)
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('error state: a builder-error box whose retry calls onRetry', () => {
    localStorage.clear()
    const onRetry = vi.fn()
    render(<BuilderLoadState workflowId="w_9" onBack={vi.fn()} message="读取失败" onRetry={onRetry} />)
    expect(document.querySelector('[data-part="builder-error"]')).not.toBeNull()
    expect(document.querySelector('[data-part="builder-loading"]')).toBeNull()
    const retry = document.querySelector<HTMLElement>('[data-part="builder-retry"]')
    if (retry === null) throw new Error('the retry button did not render')
    fireEvent.click(retry)
    expect(onRetry).toHaveBeenCalledTimes(1)
  })
})
